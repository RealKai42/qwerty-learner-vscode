import { describe, expect, it } from 'vitest'
import { kanaReading, romajiToHiragana } from '../src/core/kana'
import { generateWordSoundSrc, resolvePronunciationType, spokenWord } from '../src/core/pronunciation'

describe('pronunciation & kana', () => {
  it('cleans punctuation that causes Youdao HTTP 500 (Issue #66)', () => {
    expect(spokenWord("don't")).toBe("don't")
    expect(spokenWord('R&D')).toBe('r and d')
    expect(spokenWord('goodbye !')).toBe('goodbye!')
    expect(spokenWord('(test) "hello"')).toBe('test hello')
    expect(spokenWord('  outdoor   swimming pool  ')).toBe('outdoor swimming pool')
  })

  it('converts romaji and notation to kana accurately', () => {
    expect(romajiToHiragana('koukyou')).toBe('こうきょう')
    expect(romajiToHiragana('gakkou')).toBe('がっこう')
    expect(kanaReading('sukaato', 'スカート')).toBe('スカート')
    expect(kanaReading('kinyoubi', '金曜日(きんようび)')).toBe('きんようび')
  })

  it('resolves language-appropriate pronunciation types (Issue #84)', () => {
    expect(resolvePronunciationType('en', 'us')).toBe('us')
    expect(resolvePronunciationType('en', 'uk')).toBe('uk')
    expect(resolvePronunciationType('en', 'close')).toBeNull()
    expect(resolvePronunciationType('romaji', 'us')).toBe('romaji')
    expect(resolvePronunciationType('de', 'us')).toBe('de')
    expect(resolvePronunciationType('ja', 'uk')).toBe('ja')
    expect(resolvePronunciationType('romaji', 'close')).toBeNull()
  })

  it('generates properly URL-encoded Youdao TTS URLs for all languages', () => {
    expect(generateWordSoundSrc('outdoor swimming pool', 'us')).toBe(
      'https://dict.youdao.com/dictvoice?audio=outdoor%20swimming%20pool&type=2',
    )
    expect(generateWordSoundSrc('television/TV', 'uk')).toBe(
      'https://dict.youdao.com/dictvoice?audio=television&type=1',
    )
    expect(generateWordSoundSrc('sukaato', 'romaji', 'スカート')).toBe(
      `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent('スカート')}&le=jap`,
    )
    expect(generateWordSoundSrc('Auf Wiedersehen !', 'de')).toBe(
      `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent('Auf Wiedersehen!')}&le=de`,
    )
  })
})
