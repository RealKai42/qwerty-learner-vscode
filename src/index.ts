import path from 'path'
import * as vscode from 'vscode'
import { AudioPlayer } from './audio/AudioPlayer'
import { KeySoundService } from './audio/KeySoundService'
import { VoiceService } from './audio/VoiceService'
import { PluginState, WRONG_WORDS_DICT_ID } from './core/PluginState'
import { escapeMarkdown } from './core/wordUtils'
import { DictCatalog } from './dicts/DictCatalog'
import { DEFAULT_DICT_SOURCES, DictManager } from './dicts/DictManager'
import { DEFAULT_EXAMPLE_SOURCES, ExampleService, highlightWordInSentence } from './dicts/ExampleService'
import { InputInterceptor } from './input/InputInterceptor'
import { WrongWordStore } from './storage/WrongWordStore'
import { DictionaryResource, ExtensionConfig, Word } from './typings'

const CMD = {
  start: 'qwerty-learner.start',
  changeDict: 'qwerty-learner.changeDict',
  changeChapter: 'qwerty-learner.changeChapter',
  prevChapter: 'qwerty-learner.prevChapter',
  nextChapter: 'qwerty-learner.nextChapter',
  prevWord: 'qwerty-learner.prevWord',
  nextWord: 'qwerty-learner.nextWord',
  playVoice: 'qwerty-learner.playVoice',
  copyWord: 'qwerty-learner.copyWord',
  toggleWordVisibility: 'qwerty-learner.toggleWordVisibility',
  toggleTranslation: 'qwerty-learner.toggleTranslation',
  togglePhonetic: 'qwerty-learner.togglePhonetic',
  toggleDicName: 'qwerty-learner.toggleDicName',
  toggleReadOnlyMode: 'qwerty-learner.toggleReadOnlyMode',
  toggleChapterCycleMode: 'qwerty-learner.toggleChapterCycleMode',
  toggleRandomMode: 'qwerty-learner.toggleRandomMode',
  openWrongWords: 'qwerty-learner.openWrongWords',
  practiceWrongWords: 'qwerty-learner.practiceWrongWords',
  clearWrongWords: 'qwerty-learner.clearWrongWords',
  refreshDictCache: 'qwerty-learner.refreshDictCache',
  clearCache: 'qwerty-learner.clearCache',
} as const

function readConfig(): ExtensionConfig {
  const cfg = vscode.workspace.getConfiguration('qwerty-learner')
  return {
    inputMode: cfg.get('inputMode', 'auto'),
    keySound: cfg.get('keySound', true),
    voiceType: cfg.get('voiceType', 'us'),
    phonetic: cfg.get('phonetic', 'us'),
    showTranslation: cfg.get('showTranslation', true),
    showExampleInTooltip: cfg.get('showExampleInTooltip', true),
    chapterLength: cfg.get('chapterLength', 20),
    wordExerciseTime: cfg.get('wordExerciseTime', 1),
    highlightWrongColor: cfg.get('highlightWrongColor', '#EE3D11'),
    highlightWrongDelay: cfg.get('highlightWrongDelay', 400),
    readOnlyInterval: cfg.get('readOnlyInterval', 5000),
    placeholder: cfg.get('placeholder', '-'),
    random: cfg.get('random', false),
    chapterCycle: cfg.get('chapterCycle', false),
    ignoreCase: cfg.get('ignoreCase', false),
    dictSources: cfg.get('dictSources', DEFAULT_DICT_SOURCES),
    exampleSources: cfg.get('exampleSources', DEFAULT_EXAMPLE_SOURCES),
    customDictPaths: cfg.get('customDictPaths', []),
    audioCacheLimitMB: cfg.get('audioCacheLimitMB', 50),
  }
}

let activeAudioPlayer: AudioPlayer | null = null
let activeInterceptor: InputInterceptor | null = null
let activeReadOnlyTimer: NodeJS.Timeout | null = null
let activeWrongTimer: NodeJS.Timeout | null = null

export function activate(context: vscode.ExtensionContext): void {
  const storageDir = context.globalStorageUri.fsPath
  const extensionPath = context.extensionPath

  context.globalState.setKeysForSync(['dictKey', 'dictProgressMap'])

  const audioPlayer = new AudioPlayer({
    click: path.join(extensionPath, 'assets', 'sounds', 'click.wav'),
    wrong: path.join(extensionPath, 'assets', 'sounds', 'beep.wav'),
    success: path.join(extensionPath, 'assets', 'sounds', 'hint.wav'),
  })
  activeAudioPlayer = audioPlayer

  const keySound = new KeySoundService(audioPlayer, () => readConfig().keySound)
  const voiceService = new VoiceService(storageDir, audioPlayer, readConfig().audioCacheLimitMB)
  const dictCatalog = new DictCatalog(extensionPath)
  const dictManager = new DictManager(extensionPath, storageDir)
  const exampleService = new ExampleService(storageDir)
  const wrongWordStore = new WrongWordStore(storageDir)

  // Synchronously load the saved dictionary if locally available (custom file, downloaded cache, or bundled default)
  // so activation is non-blocking (<5ms) AND returning users never flash CET-4 or lose refreshed caches.
  const defaultDict = dictCatalog.getDefault()
  const savedDictId = context.globalState.get<string>('dictKey', defaultDict.id)
  const savedDict = dictCatalog.findById(savedDictId, readConfig().customDictPaths)

  let initialDict: DictionaryResource = defaultDict
  let initialWords: Word[] = []
  let needsAsyncRestore: DictionaryResource | null = null

  if (savedDict) {
    const localWords = dictManager.loadLocalSync(savedDict)
    if (localWords && localWords.length > 0) {
      initialDict = savedDict
      initialWords = localWords
    } else {
      initialDict = defaultDict
      initialWords = dictManager.loadLocalSync(defaultDict) ?? []
      if (savedDict.id !== defaultDict.id) {
        needsAsyncRestore = savedDict
      }
    }
  } else {
    initialWords = dictManager.loadLocalSync(defaultDict) ?? []
  }

  const pluginState = new PluginState(initialDict, initialWords, context.globalState, {
    getConfig: readConfig,
    persistDictKey: (id) => void context.globalState.update('dictKey', id),
    persistFlag: (key, val) => void context.globalState.update(key, val),
  })

  // Track last normal dictionary so clearing wrong-words while practicing returns cleanly
  let lastNormalDict: DictionaryResource = initialDict
  // Monotonic sequence guard preventing slow earlier dict downloads from overwriting newer user actions
  let dictLoadSeq = 0
  // Single deduplicated promise when restoring an uncached non-default dictionary on startup
  let pendingRestore: Promise<boolean> | null = null
  let awaitingRestoreForStart = false

  // StatusBar items (pure minimal 摸鱼 layout)
  const dictBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, -99)
  const wordBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, -100)
  const inputBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, -101)
  const playVoiceBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, -102)
  const translationBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, -103)
  const prevWordBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, -104)
  const nextWordBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, -105)

  dictBar.command = CMD.toggleDicName
  wordBar.command = CMD.copyWord
  playVoiceBar.command = CMD.playVoice
  translationBar.command = CMD.toggleTranslation
  prevWordBar.text = '$(chevron-left)'
  prevWordBar.tooltip = '上一个单词 (←)'
  prevWordBar.command = CMD.prevWord
  nextWordBar.text = '$(chevron-right)'
  nextWordBar.tooltip = '下一个单词 (→)'
  nextWordBar.command = CMD.nextWord

  const allBars = [dictBar, wordBar, inputBar, playVoiceBar, translationBar, prevWordBar, nextWordBar]
  allBars.forEach((item) => context.subscriptions.push(item))

  let shownFallbackTip = false
  const interceptor = new InputInterceptor({
    isReadOnly: () => pluginState.readOnlyMode,
    onChar: (ch) => handleTypedChar(ch),
    onFallbackToDocumentEdit: () => {
      if (!shownFallbackTip) {
        shownFallbackTip = true
        void vscode.window.showInformationMessage(
          'Qwerty Learner: 检测到其他插件已占用 type 命令（如 Vim），已自动切换为文档兼容输入模式。',
        )
      }
    },
  })
  activeInterceptor = interceptor
  context.subscriptions.push(interceptor)
  context.subscriptions.push({ dispose: () => audioPlayer.dispose() })

  function syncContexts() {
    void vscode.commands.executeCommand('setContext', 'qwertyLearner.active', pluginState.isStart)
    void vscode.commands.executeCommand('setContext', 'qwertyLearner.readOnly', pluginState.readOnlyMode)
  }

  // Stable callback reference so ExampleService deduplicates pending listeners cleanly
  const refreshTooltipOnExampleLoad = () => {
    if (pluginState.isStart) {
      wordBar.tooltip = buildWordTooltip()
    }
  }

  function buildWordTooltip(): vscode.MarkdownString {
    const word = pluginState.currentWord
    // supportThemeIcons=false prevents VS Code from expanding $(...) codicon syntax in untrusted dictionary/example text
    const md = new vscode.MarkdownString()
    if (!word) {
      md.appendText('点击复制当前单词')
      return md
    }
    if (!pluginState.wordVisibility) {
      md.appendMarkdown('**默写模式中**\n\n按 `Alt+V` / `Ctrl+Alt+V` 显示单词 · 点击可复制当前单词')
      return md
    }

    const cfg = readConfig()
    const lang = word.language ?? pluginState.dict.language
    const rawPhonetic = pluginState.getCurrentPhonetic(word).replace(/[`\r\n]/g, '').trim()
    const wrongCount = wrongWordStore.getWrongCount(word, lang)

    const safeWord = escapeMarkdown(word.name)
    const safePhonetic = rawPhonetic ? `  \`/${rawPhonetic}/\`` : ''
    md.appendMarkdown(`**${safeWord}**${safePhonetic}\n\n`)
    if (word.notation) {
      md.appendMarkdown(`${escapeMarkdown(word.notation)}\n\n`)
    }
    if (word.trans.length > 0) {
      md.appendMarkdown(`${word.trans.map((t) => escapeMarkdown(t)).join('\n\n')}\n\n`)
    }

    if (cfg.showExampleInTooltip) {
      exampleService.ensureLoaded(lang, cfg.exampleSources, refreshTooltipOnExampleLoad)
      const { example, note } = exampleService.lookup(word, lang)
      if (example) {
        const sentence = example.ja
          ? escapeMarkdown(example.ja)
          : highlightWordInSentence(example.en, word.name, example.form, escapeMarkdown)
        const safeZh = escapeMarkdown(example.zh)
        md.appendMarkdown(`---\n**例句**\n\n> ${sentence}\n>\n> ${safeZh}\n\n`)
      }
      if (note?.c && note.c.length > 0) {
        const collocations = note.c
          .slice(0, 3)
          .map(([expr, zh]) => {
            const cleanExpr = expr.replace(/[`\r\n]/g, '').trim()
            return cleanExpr ? `\`${cleanExpr}\` ${escapeMarkdown(zh)}` : ''
          })
          .filter(Boolean)
          .join(' · ')
        if (collocations) {
          md.appendMarkdown(`**常用搭配**：${collocations}\n\n`)
        }
      }
      if (note?.m) {
        md.appendMarkdown(`**记忆 / 用法**：${escapeMarkdown(note.m)}\n\n`)
      }
    }

    if (wrongCount > 0) {
      md.appendMarkdown(`错词记录：已错 **${wrongCount}** 次\n\n`)
    }
    md.appendMarkdown(`---\n点击复制单词 · \`←/→\` 切词 · \`↑\` 复制 · \`↓\` 重听`)
    return md
  }

  function renderBars(options: { playAudio?: boolean } = {}) {
    dictBar.text = pluginState.getDictBarText()
    dictBar.tooltip = `${pluginState.dict.name} (${pluginState.dict.description || pluginState.dict.category})\n点击隐藏/显示词典名称`

    wordBar.text = pluginState.getWordBarText()
    wordBar.tooltip = buildWordTooltip()

    inputBar.text = pluginState.getInputBarText()

    playVoiceBar.text = pluginState.getPlayVoiceBarText()
    playVoiceBar.tooltip = '点击或按 ↓ 播放发音 (Alt+P / Ctrl+Alt+P 显隐音标)'

    translationBar.text = pluginState.getTranslationBarText()
    translationBar.tooltip = pluginState.translationVisible
      ? '点击或按 Alt+T / Ctrl+Alt+T 隐藏释义'
      : '点击或按 Alt+T / Ctrl+Alt+T 显示释义'

    if (options.playAudio) {
      playCurrentWordVoice()
    }
  }

  function playCurrentWordVoice() {
    const word = pluginState.currentWord
    if (!word) return
    const cfg = readConfig()
    const lang = word.language ?? pluginState.dict.language
    void voiceService.play(word, lang, cfg.voiceType)
    const next = pluginState.peekNextWord()
    voiceService.preload(next, next?.language ?? pluginState.dict.language, cfg.voiceType)
  }

  function resetWrongHighlight() {
    if (activeWrongTimer) {
      clearTimeout(activeWrongTimer)
      activeWrongTimer = null
    }
    pluginState.clearWrong()
    inputBar.color = undefined
  }

  function handleTypedChar(ch: string) {
    if (!pluginState.isStart || pluginState.readOnlyMode || pluginState.hasWrong) return
    const word = pluginState.currentWord
    if (!word) return

    keySound.play('click')
    const compareResult = pluginState.applyInputChar(ch)
    inputBar.text = pluginState.getInputBarText()

    if (compareResult === -2) {
      keySound.play('success')
      const { movedToNextWord } = pluginState.finishWord()
      renderBars({ playAudio: movedToNextWord })
    } else if (compareResult >= 0) {
      pluginState.wrongInput()
      inputBar.color = readConfig().highlightWrongColor
      keySound.play('wrong')
      wrongWordStore.record(
        word,
        pluginState.dict.id,
        pluginState.dict.name,
        word.language ?? pluginState.dict.language,
        { preserveSource: pluginState.isWrongWordsMode },
      )

      if (activeWrongTimer) {
        clearTimeout(activeWrongTimer)
      }
      activeWrongTimer = setTimeout(() => {
        activeWrongTimer = null
        pluginState.clearWrong()
        inputBar.color = undefined
        if (pluginState.isStart) {
          renderBars({ playAudio: false })
        }
      }, readConfig().highlightWrongDelay)
    }
  }

  function startReadOnlyInterval() {
    stopReadOnlyInterval()
    activeReadOnlyTimer = setInterval(() => {
      resetWrongHighlight()
      // Advance directly to next word regardless of wordExerciseTime in Read-Only mode
      pluginState.nextWord()
      renderBars({ playAudio: true })
    }, Math.max(500, readConfig().readOnlyInterval))
  }

  function stopReadOnlyInterval() {
    if (activeReadOnlyTimer) {
      clearInterval(activeReadOnlyTimer)
      activeReadOnlyTimer = null
    }
  }

  function startSession(): boolean {
    // Acquire input interceptor BEFORE flipping active state so a typeCommand conflict never leaves stale keybindings
    try {
      interceptor.start(readConfig().inputMode)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      void vscode.window.showErrorMessage(
        `Qwerty Learner 无法启动无痕输入拦截（${msg}）。请将 qwerty-learner.inputMode 设为 auto 或 documentEdit。`,
      )
      return false
    }

    pluginState.isStart = true
    syncContexts()
    renderBars({ playAudio: true })
    allBars.forEach((b) => b.show())
    if (pluginState.readOnlyMode) {
      startReadOnlyInterval()
    }
    return true
  }

  function stopSession() {
    pluginState.isStart = false
    syncContexts()
    interceptor.stop()
    voiceService.stop()
    stopReadOnlyInterval()
    resetWrongHighlight()
    allBars.forEach((b) => b.hide())
  }

  async function loadAndSwitchDict(
    dict: DictionaryResource,
    options: { forceRefresh?: boolean; restoreProgress?: boolean; silent?: boolean } = {},
  ): Promise<boolean> {
    const seq = ++dictLoadSeq
    const loader = () => dictManager.loadDict(dict, readConfig().dictSources, { forceRefresh: options.forceRefresh })

    const words = options.silent
      ? await loader()
      : await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: `正在加载词典「${dict.name}」...`,
            cancellable: false,
          },
          loader,
        )

    // Discard stale load if user switched to another dictionary or started interacting before background restore completed
    if (seq !== dictLoadSeq) return false

    resetWrongHighlight()
    if (dict.id !== WRONG_WORDS_DICT_ID) {
      lastNormalDict = dict
    }
    pluginState.setDictionary(dict, words, { restoreProgress: options.restoreProgress })
    if (pluginState.isStart) {
      renderBars({ playAudio: true })
    }
    return true
  }

  // Configuration hot-reload
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration('qwerty-learner')) return
      const cfg = readConfig()

      if (event.affectsConfiguration('qwerty-learner.audioCacheLimitMB')) {
        voiceService.setCacheLimitMB(cfg.audioCacheLimitMB)
      }
      if (event.affectsConfiguration('qwerty-learner.random')) {
        resetWrongHighlight()
        pluginState.syncRandomFromConfig(cfg.random)
      }
      if (event.affectsConfiguration('qwerty-learner.chapterCycle')) {
        pluginState.syncChapterCycleFromConfig(cfg.chapterCycle)
      }
      if (event.affectsConfiguration('qwerty-learner.phonetic')) {
        pluginState.syncPhoneticFromConfig(cfg.phonetic)
      }
      if (event.affectsConfiguration('qwerty-learner.showTranslation')) {
        pluginState.syncShowTranslationFromConfig(cfg.showTranslation)
      }

      const chapterLengthChanged = event.affectsConfiguration('qwerty-learner.chapterLength')
      if (chapterLengthChanged) {
        resetWrongHighlight()
      }
      pluginState.onConfigChanged({ chapterLengthChanged })

      if (event.affectsConfiguration('qwerty-learner.inputMode') && pluginState.isStart) {
        try {
          interceptor.start(cfg.inputMode)
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          void vscode.window.showErrorMessage(`Qwerty Learner 切换输入模式失败（${msg}），已暂停练习。`)
          stopSession()
          return
        }
      }
      if (event.affectsConfiguration('qwerty-learner.readOnlyInterval') && pluginState.isStart && pluginState.readOnlyMode) {
        startReadOnlyInterval()
      }

      if (pluginState.isStart) {
        renderBars({ playAudio: false })
      }
    }),
  )

  // Register all commands synchronously before any async network work
  context.subscriptions.push(
    vscode.commands.registerCommand(CMD.start, () => {
      if (pluginState.isStart) {
        stopSession()
        return
      }
      if (pendingRestore) {
        if (awaitingRestoreForStart) {
          // User pressed Start a second time while download is still pending: cancel restore and start immediately on default dict
          dictLoadSeq += 1
          needsAsyncRestore = null
          pendingRestore = null
          awaitingRestoreForStart = false
          startSession()
          return
        }
        awaitingRestoreForStart = true
        const restore = pendingRestore
        void restore
          .catch(() => false)
          .finally(() => {
            if (!awaitingRestoreForStart) return
            awaitingRestoreForStart = false
            if (!pluginState.isStart) {
              startSession()
            }
          })
        return
      }
      startSession()
    }),

    vscode.commands.registerCommand(CMD.changeDict, async () => {
      needsAsyncRestore = null
      pendingRestore = null
      awaitingRestoreForStart = false
      dictLoadSeq += 1
      const dicts = dictCatalog.getAll(readConfig().customDictPaths)
      const items = dicts.map((dict) => {
        const cached = dictManager.isCached(dict)
        const progress = pluginState.getProgress(dict.id)
        const progressLabel =
          progress.chapter > 0 || progress.order > 0 ? ` · 进度 chp.${progress.chapter + 1}` : ''
        const statusIcon = dict.isCustom ? '$(file-code) 本地' : cached ? '$(check) 已缓存' : '$(cloud-download) 在线'
        const aliasHint = dict.aliases?.length ? `  [${dict.aliases.join(' / ')}]` : ''
        return {
          label: `${dict.id === pluginState.dict.id ? '$(star-full) ' : ''}${dict.name}`,
          description: `${dict.category} · ${dict.length} 词 · ${statusIcon}${progressLabel}`,
          detail: `${dict.description}${aliasHint}`,
          dict,
        }
      })

      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: `当前词典：${pluginState.dict.name}（共 ${dicts.length} 本词典，支持中文名/别名搜索）`,
        matchOnDescription: true,
        matchOnDetail: true,
      })
      if (!picked) return

      try {
        const applied = await loadAndSwitchDict(picked.dict, { restoreProgress: true })
        if (applied && !pluginState.isStart) {
          startSession()
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        void vscode.window.showErrorMessage(msg)
      }
    }),

    vscode.commands.registerCommand(CMD.changeChapter, async () => {
      const total = pluginState.totalChapters
      if (total <= 0) return
      const chapters = Array.from({ length: total }, (_, idx) => ({
        label: `第 ${idx + 1} 章`,
        description: idx === pluginState.chapter ? '当前章节' : undefined,
        chapterIndex: idx,
      }))
      const picked = await vscode.window.showQuickPick(chapters, {
        placeHolder: `当前章节：第 ${pluginState.chapter + 1} 章 / 共 ${total} 章`,
      })
      if (picked !== undefined) {
        resetWrongHighlight()
        pluginState.chapter = picked.chapterIndex
        if (pluginState.isStart) renderBars({ playAudio: true })
      }
    }),

    vscode.commands.registerCommand(CMD.prevChapter, () => {
      resetWrongHighlight()
      pluginState.prevChapter()
      if (pluginState.isStart) renderBars({ playAudio: true })
    }),

    vscode.commands.registerCommand(CMD.nextChapter, () => {
      resetWrongHighlight()
      pluginState.nextChapter()
      if (pluginState.isStart) renderBars({ playAudio: true })
    }),

    vscode.commands.registerCommand(CMD.prevWord, () => {
      resetWrongHighlight()
      pluginState.prevWord()
      if (pluginState.isStart) renderBars({ playAudio: true })
    }),

    vscode.commands.registerCommand(CMD.nextWord, () => {
      resetWrongHighlight()
      pluginState.nextWord()
      if (pluginState.isStart) renderBars({ playAudio: true })
    }),

    vscode.commands.registerCommand(CMD.playVoice, () => {
      playCurrentWordVoice()
    }),

    vscode.commands.registerCommand(CMD.copyWord, async () => {
      const word = pluginState.currentWord
      if (!word) return
      await vscode.env.clipboard.writeText(word.name)
      void vscode.window.setStatusBarMessage(`已复制单词: ${word.name}`, 2000)
    }),

    vscode.commands.registerCommand(CMD.toggleWordVisibility, () => {
      pluginState.wordVisibility = !pluginState.wordVisibility
      if (pluginState.isStart) renderBars({ playAudio: false })
    }),

    vscode.commands.registerCommand(CMD.toggleTranslation, () => {
      pluginState.toggleTranslation()
      if (pluginState.isStart) renderBars({ playAudio: false })
    }),

    vscode.commands.registerCommand(CMD.togglePhonetic, () => {
      pluginState.togglePhonetic()
      if (pluginState.isStart) renderBars({ playAudio: false })
    }),

    vscode.commands.registerCommand(CMD.toggleDicName, () => {
      pluginState.toggleDictName()
      if (pluginState.isStart) renderBars({ playAudio: false })
    }),

    vscode.commands.registerCommand(CMD.toggleReadOnlyMode, () => {
      resetWrongHighlight()
      pluginState.readOnlyMode = !pluginState.readOnlyMode
      syncContexts()
      if (pluginState.isStart) {
        if (pluginState.readOnlyMode) {
          startReadOnlyInterval()
        } else {
          stopReadOnlyInterval()
        }
        renderBars({ playAudio: false })
      }
      void vscode.window.setStatusBarMessage(`只读模式已${pluginState.readOnlyMode ? '开启' : '关闭'}`, 2000)
    }),

    vscode.commands.registerCommand(CMD.toggleChapterCycleMode, () => {
      const enabled = pluginState.toggleChapterCycleMode()
      if (pluginState.isStart) renderBars({ playAudio: false })
      void vscode.window.setStatusBarMessage(`章节循环模式已${enabled ? '开启' : '关闭'}`, 2000)
    }),

    vscode.commands.registerCommand(CMD.toggleRandomMode, () => {
      resetWrongHighlight()
      const enabled = pluginState.toggleRandomMode()
      if (pluginState.isStart) renderBars({ playAudio: true })
      void vscode.window.setStatusBarMessage(`随机给词模式已${enabled ? '开启' : '关闭'}`, 2000)
    }),

    vscode.commands.registerCommand(CMD.openWrongWords, async () => {
      const content = wrongWordStore.formatAsMarkdown()
      const doc = await vscode.workspace.openTextDocument({ content, language: 'markdown' })
      await vscode.window.showTextDocument(doc, { preview: true })
    }),

    vscode.commands.registerCommand(CMD.practiceWrongWords, () => {
      const wrongWords = wrongWordStore.toWordList()
      if (wrongWords.length === 0) {
        void vscode.window.showInformationMessage('错词本目前为空，暂无可练习的错词。')
        return
      }
      needsAsyncRestore = null
      pendingRestore = null
      awaitingRestoreForStart = false
      resetWrongHighlight()
      dictLoadSeq += 1
      const virtualDict: DictionaryResource = {
        id: WRONG_WORDS_DICT_ID,
        name: '错词本复习',
        description: `共 ${wrongWords.length} 个错词`,
        category: '错词本',
        tags: ['错词复习'],
        url: '',
        length: wrongWords.length,
        language: 'en',
        languageCategory: 'en',
      }
      pluginState.setDictionary(virtualDict, wrongWords, { restoreProgress: false })
      if (!pluginState.isStart) {
        startSession()
      } else {
        renderBars({ playAudio: true })
      }
    }),

    vscode.commands.registerCommand(CMD.clearWrongWords, async () => {
      if (wrongWordStore.size() === 0) {
        void vscode.window.showInformationMessage('错词本已经是空的。')
        return
      }
      const choice = await vscode.window.showWarningMessage(
        `确认清空错词本中的全部 ${wrongWordStore.size()} 个单词吗？`,
        { modal: true },
        '确认清空',
      )
      if (choice === '确认清空') {
        await wrongWordStore.clear()
        if (pluginState.isWrongWordsMode) {
          try {
            await loadAndSwitchDict(lastNormalDict, { restoreProgress: true, silent: true })
          } catch {
            resetWrongHighlight()
            pluginState.setDictionary(defaultDict, dictManager.loadLocalSync(defaultDict) ?? [], { restoreProgress: true })
            if (pluginState.isStart) renderBars({ playAudio: false })
          }
        } else if (pluginState.isStart) {
          wordBar.tooltip = buildWordTooltip()
        }
        void vscode.window.setStatusBarMessage('错词本已清空', 2000)
      }
    }),

    vscode.commands.registerCommand(CMD.refreshDictCache, async () => {
      if (pluginState.isWrongWordsMode) return
      const target = needsAsyncRestore ?? pluginState.dict
      needsAsyncRestore = null
      pendingRestore = null
      awaitingRestoreForStart = false
      try {
        await loadAndSwitchDict(target, { forceRefresh: true, restoreProgress: true })
        void vscode.window.setStatusBarMessage(`已刷新词典「${target.name}」缓存`, 2500)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        void vscode.window.showErrorMessage(msg)
      }
    }),

    vscode.commands.registerCommand(CMD.clearCache, async () => {
      await Promise.all([dictManager.clearCache(), voiceService.clearCache(), exampleService.clearCache()])
      void vscode.window.showInformationMessage('Qwerty Learner: 已清空在线词典、例句与发音缓存。')
    }),
  )

  // Only when savedDict is genuinely uncached on disk (e.g. after Clear Cache), download it once in the background
  if (needsAsyncRestore) {
    const target = needsAsyncRestore
    const restoreTask = loadAndSwitchDict(target, { restoreProgress: true, silent: true })
      .then((applied) => {
        if (applied) needsAsyncRestore = null
        return applied
      })
      .catch(() => false)
      .finally(() => {
        if (pendingRestore === restoreTask) {
          pendingRestore = null
        }
      })
    pendingRestore = restoreTask
  }
}

export function deactivate(): void {
  if (activeReadOnlyTimer) {
    clearInterval(activeReadOnlyTimer)
    activeReadOnlyTimer = null
  }
  if (activeWrongTimer) {
    clearTimeout(activeWrongTimer)
    activeWrongTimer = null
  }
  activeInterceptor?.dispose()
  activeInterceptor = null
  activeAudioPlayer?.dispose()
  activeAudioPlayer = null
}
