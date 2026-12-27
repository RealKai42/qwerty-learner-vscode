export type LanguageType = 'en' | 'romaji' | 'zh' | 'ja' | 'code' | 'de' | 'kk' | 'hapin' | 'id'

export type LanguageCategoryType = 'en' | 'ja' | 'de' | 'code' | 'kk' | 'id'

export type PronunciationType = 'us' | 'uk' | 'romaji' | 'zh' | 'ja' | 'de' | 'hapin' | 'kk' | 'id'

export type VoiceSetting = 'us' | 'uk' | 'close'

export type PhoneticSetting = 'us' | 'uk' | 'close'

export type InputMode = 'auto' | 'typeCommand' | 'documentEdit'

export type KeySoundType = 'click' | 'wrong' | 'success'

export interface RawWord {
  name?: unknown
  trans?: unknown
  usphone?: unknown
  ukphone?: unknown
  notation?: unknown
}

export interface Word {
  name: string
  trans: string[]
  usphone?: string
  ukphone?: string
  notation?: string
  /** Optional per-word language override (used in multi-language wrong-word review) */
  language?: LanguageType
}

export interface DictionaryResource {
  id: string
  name: string
  description: string
  category: string
  tags: string[]
  /** Relative filename such as "CET4_T.json" or absolute path when isCustom is true */
  url: string
  length: number
  language: LanguageType
  languageCategory: LanguageCategoryType
  defaultPronIndex?: number
  /** Search aliases synced from qwerty-learner */
  aliases?: string[]
  /** True when loaded from user customDictPaths */
  isCustom?: boolean
}

export interface DictProgress {
  chapter: number
  order: number
  updatedAt: number
}

export interface WrongWordRecord {
  name: string
  trans: string[]
  usphone?: string
  ukphone?: string
  notation?: string
  language?: LanguageType
  dictId: string
  dictName: string
  wrongCount: number
  lastWrongAt: number
}

export interface WordExample {
  en: string
  ja?: string
  zh: string
  form?: string | string[]
}

export interface WordNote {
  /** High-frequency collocations: [expression, chinese] */
  c?: [string, string][]
  /** Concise Chinese memory, etymology, or usage note */
  m?: string
}

export interface ExtensionConfig {
  inputMode: InputMode
  keySound: boolean
  voiceType: VoiceSetting
  phonetic: PhoneticSetting
  showTranslation: boolean
  showExampleInTooltip: boolean
  chapterLength: number
  wordExerciseTime: number
  highlightWrongColor: string
  highlightWrongDelay: number
  readOnlyInterval: number
  placeholder: string
  random: boolean
  chapterCycle: boolean
  ignoreCase: boolean
  dictSources: string[]
  exampleSources: string[]
  customDictPaths: string[]
  audioCacheLimitMB: number
}
