import { describe, expect, it } from 'vitest'
import { PluginState, WRONG_WORDS_DICT_ID } from '../src/core/PluginState'
import { MementoLike } from '../src/storage/ProgressStore'
import { DictionaryResource, ExtensionConfig, Word } from '../src/typings'

function createMemoryMemento(initial: Record<string, unknown> = {}): MementoLike & { store: Record<string, unknown> } {
  const store: Record<string, unknown> = { ...initial }
  return {
    store,
    get<T>(key: string, defaultValue?: T): T {
      return (key in store ? store[key] : defaultValue) as T
    },
    update(key: string, value: unknown) {
      store[key] = value
    },
  }
}

function createConfig(overrides: Partial<ExtensionConfig> = {}): ExtensionConfig {
  return {
    inputMode: 'auto',
    keySound: true,
    voiceType: 'us',
    phonetic: 'us',
    showTranslation: true,
    showExampleInTooltip: true,
    chapterLength: 2,
    wordExerciseTime: 1,
    highlightWrongColor: '#EE3D11',
    highlightWrongDelay: 400,
    readOnlyInterval: 5000,
    placeholder: '-',
    random: false,
    chapterCycle: false,
    ignoreCase: false,
    dictSources: [],
    exampleSources: [],
    customDictPaths: [],
    audioCacheLimitMB: 50,
    ...overrides,
  }
}

const sampleDict: DictionaryResource = {
  id: 'cet4',
  name: 'CET-4',
  description: '四级',
  category: '中国考试',
  tags: ['大学英语'],
  url: 'CET4_T.json',
  length: 5,
  language: 'en',
  languageCategory: 'en',
}

const sampleWords: Word[] = [
  { name: 'alpha', trans: ['n. 阿尔法'], usphone: 'ˈælfə', ukphone: 'ˈælfə' },
  { name: 'beta', trans: ['n. 贝塔'], usphone: 'ˈbeɪtə', ukphone: 'ˈbiːtə' },
  { name: 'gamma', trans: ['n. 伽马'], usphone: 'ˈɡæmə' },
  { name: 'delta', trans: ['n. 德尔塔'], usphone: 'ˈdeltə' },
  { name: 'epsilon', trans: ['n. 艾普西隆'] },
]

describe('PluginState', () => {
  it('shows translation by default and toggles cleanly (fixes inverted translationVisible)', () => {
    const memento = createMemoryMemento()
    const cfg = createConfig()
    const state = new PluginState(sampleDict, sampleWords, memento, { getConfig: () => cfg })

    expect(state.translationVisible).toBe(true)
    expect(state.getTranslationBarText()).toBe('n. 阿尔法')

    state.toggleTranslation()
    expect(state.translationVisible).toBe(false)
    expect(state.getTranslationBarText()).toBe('$(eye)')
  })

  it('migrates legacy single-slot progress and tracks per-dictionary progress independently', () => {
    const memento = createMemoryMemento({ dictKey: 'cet4', chapter: 1, order: 1 })
    const cfg = createConfig()
    const state = new PluginState(sampleDict, sampleWords, memento, { getConfig: () => cfg })

    expect(state.chapter).toBe(1)
    expect(state.order).toBe(1)
    expect(state.currentWord?.name).toBe('delta')

    const otherDict: DictionaryResource = { ...sampleDict, id: 'cet6', name: 'CET-6', url: 'CET6_T.json' }
    state.setDictionary(otherDict, sampleWords)
    expect(state.chapter).toBe(0)
    expect(state.order).toBe(0)

    state.nextWord()
    expect(state.order).toBe(1)

    // Switch back to cet4 -> restores chp 1 order 1
    state.setDictionary(sampleDict, sampleWords)
    expect(state.chapter).toBe(1)
    expect(state.order).toBe(1)
  })

  it('handles typing completion, repetitions, chapter cycle, and prev/next navigation', () => {
    const memento = createMemoryMemento()
    const cfg = createConfig({ wordExerciseTime: 2 })
    const state = new PluginState(sampleDict, sampleWords, memento, { getConfig: () => cfg })

    for (const ch of 'alph') {
      expect(state.applyInputChar(ch)).toBe(-1)
    }
    expect(state.applyInputChar('a')).toBe(-2)
    expect(state.finishWord()).toEqual({ movedToNextWord: false, chapterCompleted: false })
    expect(state.currentWord?.name).toBe('alpha')

    for (const ch of 'alpha') {
      state.applyInputChar(ch)
    }
    expect(state.finishWord()).toEqual({ movedToNextWord: true, chapterCompleted: false })
    expect(state.currentWord?.name).toBe('beta')

    // Enable chapter cycle -> finishing last word in chapter stays on chapter 0
    state.toggleChapterCycleMode()
    state.nextWord()
    expect(state.chapter).toBe(0)
    expect(state.order).toBe(0)

    // Disable chapter cycle -> advances to chapter 1
    state.toggleChapterCycleMode()
    state.nextWord()
    state.nextWord()
    expect(state.chapter).toBe(1)
    expect(state.order).toBe(0)

    // prevWord at start of chapter 1 wraps back to last word of chapter 0
    state.prevWord()
    expect(state.chapter).toBe(0)
    expect(state.order).toBe(1)

    // prevChapter / nextChapter
    state.nextChapter()
    expect(state.chapter).toBe(1)
    state.prevChapter()
    expect(state.chapter).toBe(0)
    state.prevChapter()
    expect(state.chapter).toBe(2)
  })

  it('invalidates cached wordList and clamps order when chapterLength or random changes', () => {
    const memento = createMemoryMemento()
    const cfg = createConfig({ chapterLength: 2 })
    const state = new PluginState(sampleDict, sampleWords, memento, { getConfig: () => cfg })

    state.chapter = 2 // only 1 word ("epsilon")
    expect(state.totalChapters).toBe(3)
    expect(state.currentWord?.name).toBe('epsilon')

    // Increase chapterLength to 5 -> only 1 chapter now, chapter must clamp to 0
    cfg.chapterLength = 5
    state.onConfigChanged({ chapterLengthChanged: true })
    expect(state.totalChapters).toBe(1)
    expect(state.chapter).toBe(0)
    expect(state.wordList).toHaveLength(5)

    // Unrelated config change (e.g. toggling keySound) does NOT invalidate cached random slice or curInput
    state.randomMode = true
    const beforeWords = state.wordList.map((w) => w.name)
    state.applyInputChar(beforeWords[0][0])
    state.onConfigChanged({ chapterLengthChanged: false })
    expect(state.wordList.map((w) => w.name)).toEqual(beforeWords)
    expect(state.currentInput).toBe(beforeWords[0][0])
  })

  it('persists config-synced flags back to globalState so settings survive restart', () => {
    const persisted: Record<string, boolean> = {}
    const memento = createMemoryMemento()
    const cfg = createConfig()
    const state = new PluginState(sampleDict, sampleWords, memento, {
      getConfig: () => cfg,
      persistFlag: (k, v) => {
        persisted[k] = v
      },
    })

    state.syncShowTranslationFromConfig(false)
    state.syncRandomFromConfig(true)
    state.syncChapterCycleFromConfig(true)
    state.syncPhoneticFromConfig('close')

    expect(persisted).toEqual({
      translationVisible: false,
      randomMode: true,
      chapterCycleMode: true,
      phoneticVisible: false,
    })
  })

  it('renders dictation placeholder only when wordVisibility is false', () => {
    const memento = createMemoryMemento()
    const cfg = createConfig({ placeholder: '_' })
    const state = new PluginState(sampleDict, sampleWords, memento, { getConfig: () => cfg })

    expect(state.getWordBarText()).toBe('alpha')
    expect(state.getInputBarText()).toBe('')

    state.wordVisibility = false
    expect(state.getWordBarText()).toBe('$(eye-closed)')
    expect(state.getInputBarText()).toBe('_____')

    state.applyInputChar('a')
    state.applyInputChar('l')
    expect(state.getInputBarText()).toBe('al___')
  })

  it('does not overwrite normal progress when practicing wrong words', () => {
    const memento = createMemoryMemento()
    const cfg = createConfig()
    const state = new PluginState(sampleDict, sampleWords, memento, { getConfig: () => cfg })

    state.chapter = 1
    state.order = 1

    const wrongDict: DictionaryResource = { ...sampleDict, id: WRONG_WORDS_DICT_ID, name: '错词本复习' }
    state.setDictionary(wrongDict, [sampleWords[0], sampleWords[1]], { restoreProgress: false })
    expect(state.isWrongWordsMode).toBe(true)
    expect(state.chapter).toBe(0)
    expect(state.order).toBe(0)

    state.nextWord()
    // Original cet4 progress remains untouched
    expect(state.getProgress('cet4').chapter).toBe(1)
    expect(state.getProgress('cet4').order).toBe(1)
  })

  it('supports mixed Hepburn/Kunrei Japanese romaji typing and adjusts dictation placeholder length', () => {
    const jaDict: DictionaryResource = {
      ...sampleDict,
      id: 'japanese002-zh',
      name: 'N5',
      url: 'N5.json',
      language: 'romaji',
      languageCategory: 'ja',
    }
    const jaWords: Word[] = [
      { name: 'shinbun', trans: ['报纸'], notation: '新聞(しんぶん)' },
      { name: 'tsukue', trans: ['书桌'], notation: '机(つくえ)' },
    ]
    const memento = createMemoryMemento()
    const cfg = createConfig({ placeholder: '-' })
    const state = new PluginState(jaDict, jaWords, memento, { getConfig: () => cfg })

    state.wordVisibility = false
    expect(state.getInputBarText()).toBe('-------')

    expect(state.applyInputChar('s')).toBe(-1)
    expect(state.getInputBarText()).toBe('s------')

    // Switching to Kunrei 'si' shrinks remaining dictation placeholders from 7 total to 6 total
    expect(state.applyInputChar('i')).toBe(-1)
    expect(state.getInputBarText()).toBe('si----')

    // Wrong key keeps stable length during highlight, then resets to original length after wrongInput()
    expect(state.applyInputChar('x')).toBe(2)
    expect(state.getInputBarText()).toBe('six---')
    state.wrongInput()
    expect(state.getInputBarText()).toBe('-------')

    // Complete word using mixed Kunrei + nn nasal spelling ('sinn' + 'bun')
    for (const ch of 'sinnbu') {
      expect(state.applyInputChar(ch)).toBe(-1)
    }
    expect(state.applyInputChar('n')).toBe(-2)
    expect(state.finishWord()).toEqual({ movedToNextWord: true, chapterCompleted: false })
    expect(state.currentWord?.name).toBe('tsukue')
    expect(state.getInputBarText()).toBe('------')
  })

  it('applies romaji matching for Japanese words inside wrong-words review mode', () => {
    const wrongDict: DictionaryResource = {
      ...sampleDict,
      id: WRONG_WORDS_DICT_ID,
      name: '错词本复习',
      language: 'en',
    }
    const mixedWords: Word[] = [{ name: 'chiisai', trans: ['小的'], language: 'romaji' }]
    const state = new PluginState(wrongDict, mixedWords, createMemoryMemento(), {
      getConfig: () => createConfig(),
    })

    for (const ch of 'tiisa') {
      expect(state.applyInputChar(ch)).toBe(-1)
    }
    expect(state.applyInputChar('i')).toBe(-2)
  })

  it('absorbs optional terminal nn without leaking a mistake into the next word or repetition', () => {
    const jaDict: DictionaryResource = {
      ...sampleDict,
      id: 'japanese002-zh',
      name: 'N5',
      url: 'N5.json',
      language: 'romaji',
      languageCategory: 'ja',
    }
    const jaWords: Word[] = [
      { name: 'shinbun', trans: ['报纸'], notation: '新聞(しんぶん)' },
      { name: 'tsukue', trans: ['书桌'], notation: '机(つくえ)' },
    ]
    const state = new PluginState(jaDict, jaWords, createMemoryMemento(), {
      getConfig: () => createConfig({ wordExerciseTime: 1 }),
    })

    // Type shinnbun -> completes shinbun and advances to tsukue
    for (const ch of 'shinnbu') {
      expect(state.applyInputChar(ch)).toBe(-1)
    }
    expect(state.applyInputChar('n')).toBe(-2)
    expect(state.finishWord()).toEqual({ movedToNextWord: true, chapterCompleted: false })
    expect(state.currentWord?.name).toBe('tsukue')

    // Habitual trailing second 'n' from 'shinnbunn' is silently absorbed instead of failing on 'tsukue'
    expect(state.applyInputChar('n')).toBe(-1)
    expect(state.currentInput).toBe('')
    expect(state.hasWrong).toBe(false)

    // A second extra 'n' is NOT forgiven
    expect(state.applyInputChar('n')).toBe(0)
    state.wrongInput()

    // Typing 'tsukue' proceeds cleanly
    for (const ch of 'tsuku') {
      expect(state.applyInputChar(ch)).toBe(-1)
    }
    expect(state.applyInputChar('e')).toBe(-2)

    // Word starting AND ending with 'n' (nihon) repeated twice: both single-n and double-nn typists succeed
    const repeatWords: Word[] = [{ name: 'nihon', trans: ['日本'], notation: '日本(にほん)' }]
    const repStateSingle = new PluginState(jaDict, repeatWords, createMemoryMemento(), {
      getConfig: () => createConfig({ wordExerciseTime: 2 }),
    })
    for (const ch of 'niho') expect(repStateSingle.applyInputChar(ch)).toBe(-1)
    expect(repStateSingle.applyInputChar('n')).toBe(-2)
    expect(repStateSingle.finishWord()).toEqual({ movedToNextWord: false, chapterCompleted: false })
    for (const ch of 'niho') expect(repStateSingle.applyInputChar(ch)).toBe(-1)
    expect(repStateSingle.applyInputChar('n')).toBe(-2)

    const repStateDouble = new PluginState(jaDict, repeatWords, createMemoryMemento(), {
      getConfig: () => createConfig({ wordExerciseTime: 2 }),
    })
    for (const ch of 'niho') expect(repStateDouble.applyInputChar(ch)).toBe(-1)
    expect(repStateDouble.applyInputChar('n')).toBe(-2)
    expect(repStateDouble.finishWord()).toEqual({ movedToNextWord: false, chapterCompleted: false })
    // User types extra trailing 'n' from 'nihonn', then starts rep 2 with 'nihon'
    expect(repStateDouble.applyInputChar('n')).toBe(-1)
    expect(repStateDouble.applyInputChar('n')).toBe(-1)
    expect(repStateDouble.currentInput).toBe('n')
    for (const ch of 'iho') expect(repStateDouble.applyInputChar(ch)).toBe(-1)
    expect(repStateDouble.applyInputChar('n')).toBe(-2)

    // Genuine mistake ('x') after ambiguous 'n' is still caught as wrong
    const repStateWrong = new PluginState(jaDict, repeatWords, createMemoryMemento(), {
      getConfig: () => createConfig({ wordExerciseTime: 2 }),
    })
    for (const ch of 'niho') expect(repStateWrong.applyInputChar(ch)).toBe(-1)
    expect(repStateWrong.applyInputChar('n')).toBe(-2)
    repStateWrong.finishWord()
    expect(repStateWrong.applyInputChar('n')).toBe(-1)
    expect(repStateWrong.applyInputChar('x')).toBe(1)
  })
})
