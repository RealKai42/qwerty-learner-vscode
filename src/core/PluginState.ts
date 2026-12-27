import {
  compareRomajiWord,
  compareWord,
  formatTranslationText,
  getOptionalTrailingNasal,
  shuffleArray,
} from './wordUtils'
import { DictionaryResource, ExtensionConfig, Word } from '../typings'
import { MementoLike, ProgressStore } from '../storage/ProgressStore'

export const WRONG_WORDS_DICT_ID = '__wrong_words__'

export interface StateCallbacks {
  getConfig: () => ExtensionConfig
  persistDictKey?: (dictId: string) => void
  persistFlag?: (key: string, value: boolean) => void
}

export class PluginState {
  public dict: DictionaryResource
  private dictWords: Word[] = []
  private dictRevision = 0

  public isStart = false
  public hasWrong = false
  public chapterCycleMode: boolean
  public hideDictName: boolean
  public translationVisible: boolean
  public phoneticVisible: boolean

  private _chapter = 0
  private _order = 0
  private _wordVisibility: boolean
  private _readOnlyMode = false
  private _randomMode: boolean
  private curInput = ''
  private activeMatchedSpelling: string | null = null
  private lastCompletedTrailingNasal: string | null = null
  private pendingTrailingNasal: string | null = null
  private trailingNasalShiftable: string | null = null
  private currentExerciseCount = 0

  private cachedSlice: {
    words: Word[]
    dictId: string
    chapter: number
    chapterLength: number
    random: boolean
    revision: number
  } | null = null

  private readonly progressStore: ProgressStore
  private readonly callbacks: StateCallbacks

  constructor(
    initialDict: DictionaryResource,
    initialWords: Word[],
    stateStore: MementoLike,
    callbacks: StateCallbacks,
  ) {
    this.callbacks = callbacks
    this.progressStore = new ProgressStore(stateStore)

    const cfg = callbacks.getConfig()
    this.dict = initialDict
    this.dictWords = initialWords

    this._wordVisibility = stateStore.get<boolean>('wordVisibility', true)
    this.hideDictName = stateStore.get<boolean>('hideDictName', false)
    this.translationVisible = stateStore.get<boolean>('translationVisible', cfg.showTranslation)
    this.phoneticVisible = stateStore.get<boolean>('phoneticVisible', cfg.phonetic !== 'close')
    this.chapterCycleMode = stateStore.get<boolean>('chapterCycleMode', cfg.chapterCycle)
    this._randomMode = stateStore.get<boolean>('randomMode', cfg.random)

    const saved = this.progressStore.get(initialDict.id)
    this._chapter = this.clampChapter(saved.chapter)
    this._order = this.clampOrder(saved.order)
  }

  public setDictionary(dict: DictionaryResource, words: Word[], options: { restoreProgress?: boolean } = {}): void {
    this.dict = dict
    this.dictWords = words
    this.dictRevision += 1
    this.cachedSlice = null
    this.clearInput()
    this.hasWrong = false
    this.currentExerciseCount = 0

    if (dict.id !== WRONG_WORDS_DICT_ID) {
      this.callbacks.persistDictKey?.(dict.id)
    }

    if (options.restoreProgress !== false && dict.id !== WRONG_WORDS_DICT_ID) {
      const saved = this.progressStore.get(dict.id)
      this._chapter = this.clampChapter(saved.chapter)
      this._order = this.clampOrder(saved.order)
    } else {
      this._chapter = 0
      this._order = 0
    }
  }

  public getProgress(dictId: string) {
    return this.progressStore.get(dictId)
  }

  public get chapterLength(): number {
    return Math.max(1, this.callbacks.getConfig().chapterLength)
  }

  public get totalChapters(): number {
    if (this.dictWords.length === 0) return 0
    return Math.ceil(this.dictWords.length / this.chapterLength)
  }

  public get chapter(): number {
    return this._chapter
  }

  public set chapter(value: number) {
    this._chapter = this.clampChapter(value)
    this._order = 0
    this.clearInput()
    this.hasWrong = false
    this.currentExerciseCount = 0
    this.cachedSlice = null
    this.saveProgress()
  }

  public get order(): number {
    return this._order
  }

  public set order(value: number) {
    this._order = this.clampOrder(value)
    this.clearInput()
    this.hasWrong = false
    this.currentExerciseCount = 0
    this.saveProgress()
  }

  public get wordVisibility(): boolean {
    return this._wordVisibility
  }

  public set wordVisibility(value: boolean) {
    this._wordVisibility = value
    this.callbacks.persistFlag?.('wordVisibility', value)
  }

  public get readOnlyMode(): boolean {
    return this._readOnlyMode
  }

  public set readOnlyMode(value: boolean) {
    this._readOnlyMode = value
  }

  public get randomMode(): boolean {
    return this._randomMode
  }

  public set randomMode(value: boolean) {
    this._randomMode = value
    this.cachedSlice = null
    this.clearInput()
    this.hasWrong = false
    this.currentExerciseCount = 0
    this.callbacks.persistFlag?.('randomMode', value)
  }

  public get wordList(): Word[] {
    const chLen = this.chapterLength
    const random = this._randomMode
    if (
      this.cachedSlice &&
      this.cachedSlice.dictId === this.dict.id &&
      this.cachedSlice.chapter === this._chapter &&
      this.cachedSlice.chapterLength === chLen &&
      this.cachedSlice.random === random &&
      this.cachedSlice.revision === this.dictRevision
    ) {
      return this.cachedSlice.words
    }

    const start = this._chapter * chLen
    let slice = this.dictWords.slice(start, start + chLen)
    if (random && slice.length > 1) {
      slice = shuffleArray(slice)
    }

    this.cachedSlice = {
      words: slice,
      dictId: this.dict.id,
      chapter: this._chapter,
      chapterLength: chLen,
      random,
      revision: this.dictRevision,
    }
    return slice
  }

  public get currentWord(): Word | undefined {
    const list = this.wordList
    if (list.length === 0) return undefined
    if (this._order >= list.length) {
      this._order = 0
    }
    return list[this._order]
  }

  public peekNextWord(): Word | undefined {
    const list = this.wordList
    if (list.length === 0) return undefined
    if (this._order + 1 < list.length) {
      return list[this._order + 1]
    }
    if (this.chapterCycleMode) {
      return list[0]
    }
    const nextChapterIdx = this._chapter + 1 < this.totalChapters ? this._chapter + 1 : 0
    return this.dictWords[nextChapterIdx * this.chapterLength]
  }

  public get currentInput(): string {
    return this.curInput
  }

  public get isWrongWordsMode(): boolean {
    return this.dict.id === WRONG_WORDS_DICT_ID
  }

  public onConfigChanged(options: { chapterLengthChanged?: boolean } = {}): void {
    if (options.chapterLengthChanged) {
      this._chapter = this.clampChapter(this._chapter)
      this.cachedSlice = null
      this._order = this.clampOrder(this._order)
      this.clearInput()
      this.hasWrong = false
      this.currentExerciseCount = 0
    }
  }

  public syncRandomFromConfig(value: boolean): void {
    this._randomMode = value
    this.cachedSlice = null
    this.clearInput()
    this.hasWrong = false
    this.currentExerciseCount = 0
    this.callbacks.persistFlag?.('randomMode', value)
  }

  public syncChapterCycleFromConfig(value: boolean): void {
    this.chapterCycleMode = value
    this.callbacks.persistFlag?.('chapterCycleMode', value)
  }

  public syncPhoneticFromConfig(value: ExtensionConfig['phonetic']): void {
    this.phoneticVisible = value !== 'close'
    this.callbacks.persistFlag?.('phoneticVisible', this.phoneticVisible)
  }

  public syncShowTranslationFromConfig(value: boolean): void {
    this.translationVisible = value
    this.callbacks.persistFlag?.('translationVisible', value)
  }

  public toggleDictName(): boolean {
    this.hideDictName = !this.hideDictName
    this.callbacks.persistFlag?.('hideDictName', this.hideDictName)
    return this.hideDictName
  }

  public toggleTranslation(): boolean {
    this.translationVisible = !this.translationVisible
    this.callbacks.persistFlag?.('translationVisible', this.translationVisible)
    return this.translationVisible
  }

  public togglePhonetic(): boolean {
    this.phoneticVisible = !this.phoneticVisible
    this.callbacks.persistFlag?.('phoneticVisible', this.phoneticVisible)
    return this.phoneticVisible
  }

  public toggleChapterCycleMode(): boolean {
    this.chapterCycleMode = !this.chapterCycleMode
    this.callbacks.persistFlag?.('chapterCycleMode', this.chapterCycleMode)
    return this.chapterCycleMode
  }

  public toggleRandomMode(): boolean {
    this.randomMode = !this.randomMode
    return this.randomMode
  }

  /**
   * Append a single typed character and evaluate against the current word.
   * Returns compare result: -2 (completed), -1 (valid prefix), >= 0 (wrong at index).
   */
  public applyInputChar(ch: string): number {
    const word = this.currentWord
    if (!word) return -1

    const ignoreCase = this.callbacks.getConfig().ignoreCase

    // Handle optional trailing `n` from a just-completed romaji word ending in terminal `n` (e.g. `shinbun` -> `shinbunn`)
    if (this.pendingTrailingNasal !== null && this.curInput === '') {
      const pending = this.pendingTrailingNasal
      this.pendingTrailingNasal = null
      const matchesPending = ignoreCase ? ch.toLowerCase() === pending.toLowerCase() : ch === pending
      if (matchesPending) {
        const evalFirst = this.evaluateWordInput(word, ch, ignoreCase)
        if (evalFirst.result >= 0) {
          // Next word cannot start with this nasal -> silently absorb it as the previous word's second `n`
          return -1
        }
        // Next word can also start with `n` (e.g. `neko` or repeating `nihon`) -> accept it, but allow
        // retroactively attributing it to the prior word if the very next keystroke starts the new word.
        this.curInput = ch
        if (evalFirst.matchedSpelling !== null) {
          this.activeMatchedSpelling = evalFirst.matchedSpelling
        }
        if (evalFirst.result === -2) {
          this.lastCompletedTrailingNasal = this.computeTrailingNasal(word, this.curInput, ignoreCase)
        } else {
          this.trailingNasalShiftable = pending
        }
        return evalFirst.result
      }
    }

    const shiftable = this.trailingNasalShiftable
    this.trailingNasalShiftable = null

    const candidateInput = this.curInput + ch
    const normalEval = this.evaluateWordInput(word, candidateInput, ignoreCase)

    if (normalEval.result >= 0 && shiftable !== null) {
      // Previous keystroke was ambiguous between trailing `n` and new word's first `n`.
      // If starting the new word fresh with `ch` succeeds, shift that earlier `n` back to the prior word.
      const shiftedEval = this.evaluateWordInput(word, ch, ignoreCase)
      if (shiftedEval.result < 0) {
        this.curInput = ch
        this.activeMatchedSpelling = shiftedEval.matchedSpelling
        this.lastCompletedTrailingNasal =
          shiftedEval.result === -2 ? this.computeTrailingNasal(word, this.curInput, ignoreCase) : null
        return shiftedEval.result
      }
    }

    this.curInput = candidateInput
    if (normalEval.matchedSpelling !== null) {
      this.activeMatchedSpelling = normalEval.matchedSpelling
    }
    this.lastCompletedTrailingNasal =
      normalEval.result === -2 ? this.computeTrailingNasal(word, this.curInput, ignoreCase) : null
    return normalEval.result
  }

  public wrongInput(): void {
    this.hasWrong = true
    this.clearInput()
  }

  public clearWrong(): void {
    this.hasWrong = false
  }

  /**
   * Advance exercise count or move to next word when required repetitions are finished.
   */
  public finishWord(): { movedToNextWord: boolean; chapterCompleted: boolean } {
    const trailingNasal = this.lastCompletedTrailingNasal
    this.clearInput()
    this.currentExerciseCount += 1
    const targetReps = Math.max(1, this.callbacks.getConfig().wordExerciseTime)
    if (this.currentExerciseCount >= targetReps) {
      const chapterCompleted = this.nextWord()
      this.pendingTrailingNasal = trailingNasal
      return { movedToNextWord: true, chapterCompleted }
    }
    this.pendingTrailingNasal = trailingNasal
    return { movedToNextWord: false, chapterCompleted: false }
  }

  public prevWord(): void {
    this.clearInput()
    this.hasWrong = false
    this.currentExerciseCount = 0

    if (this._order > 0) {
      this._order -= 1
    } else if (this.totalChapters > 1) {
      this._chapter = this._chapter > 0 ? this._chapter - 1 : this.totalChapters - 1
      this.cachedSlice = null
      this._order = Math.max(0, this.wordList.length - 1)
    } else if (this.wordList.length > 0) {
      this._order = this.wordList.length - 1
    }
    this.saveProgress()
  }

  public nextWord(): boolean {
    this.clearInput()
    this.hasWrong = false
    this.currentExerciseCount = 0

    const list = this.wordList
    if (list.length === 0) return false

    let chapterCompleted = false
    if (this._order >= list.length - 1) {
      chapterCompleted = true
      if (!this.chapterCycleMode && this.totalChapters > 0) {
        this._chapter = this._chapter >= this.totalChapters - 1 ? 0 : this._chapter + 1
      }
      this._order = 0
      this.cachedSlice = null
    } else {
      this._order += 1
    }
    this.saveProgress()
    return chapterCompleted
  }

  public prevChapter(): void {
    if (this.totalChapters <= 1) return
    this.chapter = this._chapter > 0 ? this._chapter - 1 : this.totalChapters - 1
  }

  public nextChapter(): void {
    if (this.totalChapters <= 1) return
    this.chapter = this._chapter >= this.totalChapters - 1 ? 0 : this._chapter + 1
  }

  public getDictBarText(): string {
    const listLen = this.wordList.length
    const progress = listLen > 0 ? `chp.${this._chapter + 1} ${this._order + 1}/${listLen}` : '空词典'
    const modeBadges = [
      this._readOnlyMode ? '$(book)' : '',
      this.chapterCycleMode ? '$(sync)' : '',
      this._randomMode ? '$(sparkle)' : '',
    ]
      .filter(Boolean)
      .join('')
    const badgeSuffix = modeBadges ? ` ${modeBadges}` : ''

    if (this.hideDictName) {
      return `$(book) ${progress}${badgeSuffix}`
    }
    return `${this.dict.name} ${progress}${badgeSuffix}`
  }

  public getWordBarText(): string {
    const word = this.currentWord
    if (!word) return ''
    if (!this._wordVisibility) return '$(eye-closed)'
    return word.name
  }

  public getInputBarText(): string {
    const word = this.currentWord
    if (!word) return ''

    const placeholder = this.callbacks.getConfig().placeholder
    if (this._wordVisibility || placeholder === '') {
      return this.curInput
    }
    const targetLen = (this.activeMatchedSpelling ?? word.name).length
    const remaining = Math.max(0, targetLen - this.curInput.length)
    return this.curInput + placeholder.repeat(remaining)
  }

  public getPlayVoiceBarText(): string {
    const word = this.currentWord
    if (!word) return ''

    if (!this.phoneticVisible) {
      return '$(unmute)'
    }
    const phonetic = this.getCurrentPhonetic(word)
    return phonetic ? `$(unmute) /${phonetic}/` : '$(unmute)'
  }

  public getTranslationBarText(): string {
    const word = this.currentWord
    if (!word) return ''
    if (!this.translationVisible) {
      return '$(eye)'
    }
    return formatTranslationText(word) || '$(eye)'
  }

  public getCurrentPhonetic(word: Word | undefined = this.currentWord): string {
    if (!word) return ''
    const mode = this.callbacks.getConfig().phonetic
    if (mode === 'uk') {
      return word.ukphone || word.usphone || ''
    }
    return word.usphone || word.ukphone || ''
  }

  private evaluateWordInput(
    word: Word,
    input: string,
    ignoreCase: boolean,
  ): { result: number; matchedSpelling: string | null } {
    const effectiveLanguage = word.language ?? this.dict.language
    if (effectiveLanguage === 'romaji') {
      return compareRomajiWord(word.name, input, ignoreCase)
    }
    return { result: compareWord(word.name, input, ignoreCase), matchedSpelling: null }
  }

  private computeTrailingNasal(word: Word, completedInput: string, ignoreCase: boolean): string | null {
    const effectiveLanguage = word.language ?? this.dict.language
    if (effectiveLanguage !== 'romaji') return null
    return getOptionalTrailingNasal(word.name, completedInput, ignoreCase)
  }

  private clearInput(): void {
    this.curInput = ''
    this.activeMatchedSpelling = null
    this.lastCompletedTrailingNasal = null
    this.pendingTrailingNasal = null
    this.trailingNasalShiftable = null
  }

  private clampChapter(value: number): number {
    if (this.totalChapters <= 0) return 0
    return Math.min(Math.max(0, Math.floor(value)), this.totalChapters - 1)
  }

  private clampOrder(value: number): number {
    const len = this.wordList.length
    if (len <= 0) return 0
    return Math.min(Math.max(0, Math.floor(value)), len - 1)
  }

  private saveProgress(): void {
    if (this.dict.id === WRONG_WORDS_DICT_ID) return
    this.progressStore.save(this.dict.id, this._chapter, this._order)
  }
}
