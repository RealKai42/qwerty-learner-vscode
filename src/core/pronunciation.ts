import { LanguageType, PronunciationType, VoiceSetting } from '../typings'
import { kanaReading } from './kana'

const PRONUNCIATION_API = 'https://dict.youdao.com/dictvoice?audio='

/**
 * Clean headwords before sending to Youdao TTS (ported from RealKai42/qwerty-learner).
 * Youdao returns HTTP 500 for parentheses, quotes, encoded "&", slashes, and space before !/?.
 */
export function spokenWord(word: string): string {
  const withoutAmpersand = word.includes('&') ? word.replace(/&/g, ' and ').toLowerCase() : word
  const withoutMarks = withoutAmpersand.replace(/[()（）「」"“”]/g, '')
  const withoutLooseQuotes = withoutMarks.replace(/['‘’]+/g, (marks, offset, text) => {
    const before = text[offset - 1] ?? ''
    const after = text[offset + marks.length] ?? ''
    if (/[A-Za-z]/.test(before) && /[A-Za-z]/.test(after)) return marks
    return ''
  })
  return withoutLooseQuotes
    .replace(/\s+/g, ' ')
    .replace(/ ([!?])/g, '$1')
    .trim()
}

export function resolvePronunciationType(language: LanguageType, voiceSetting: VoiceSetting): PronunciationType | null {
  if (voiceSetting === 'close') return null
  switch (language) {
    case 'en':
    case 'code':
      return voiceSetting
    case 'romaji':
      return 'romaji'
    case 'ja':
      return 'ja'
    case 'de':
      return 'de'
    case 'zh':
      return 'zh'
    case 'hapin':
      return 'hapin'
    case 'kk':
      return 'kk'
    case 'id':
      return 'id'
    default:
      return voiceSetting
  }
}

export function generateWordSoundSrc(word: string, pronunciation: PronunciationType, notation?: string): string {
  const source = word.split('/')[0]
  const cleaned = spokenWord(source)
  if (!cleaned) return ''

  const spoken = pronunciation === 'romaji' ? kanaReading(cleaned, notation) : cleaned
  const encoded = encodeURIComponent(spoken)

  switch (pronunciation) {
    case 'uk':
      return `${PRONUNCIATION_API}${encoded}&type=1`
    case 'us':
      return `${PRONUNCIATION_API}${encoded}&type=2`
    case 'romaji':
    case 'ja':
      return `${PRONUNCIATION_API}${encoded}&le=jap`
    case 'zh':
      return `${PRONUNCIATION_API}${encoded}&le=zh`
    case 'de':
      return `${PRONUNCIATION_API}${encoded}&le=de`
    case 'hapin':
    case 'kk':
      return `${PRONUNCIATION_API}${encoded}&le=ru`
    case 'id':
      return `${PRONUNCIATION_API}${encoded}&le=id`
    default:
      return ''
  }
}
