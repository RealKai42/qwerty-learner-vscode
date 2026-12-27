import { describe, expect, it } from 'vitest'
import { matchRomajiInput } from '../src/core/kana'
import {
  compareRomajiWord,
  compareWord,
  escapeMarkdown,
  formatTranslationText,
  getOptionalTrailingNasal,
  normalizeWord,
  normalizeWordList,
  sanitizeStatusBarText,
  shuffleArray,
} from '../src/core/wordUtils'

describe('wordUtils', () => {
  it('sanitizes newlines and tabs for status bar display (Issue #56)', () => {
    expect(sanitizeStatusBarText('n. 取消\nvt. 撤销\r\n  删去')).toBe('n. 取消 vt. 撤销 删去')
  })

  it('normalizes dirty word entries safely (string trans, null trans, newlines)', () => {
    expect(
      normalizeWord({
        name: 'stun',
        trans: '使震惊\n使晕倒',
        usphone: "'stʌn",
      }),
    ).toEqual({
      name: 'stun',
      trans: ['使震惊 使晕倒'],
      usphone: "'stʌn",
    })

    expect(
      normalizeWord({
        name: 'around the corner',
        trans: [null, '在拐角处', undefined],
      }),
    ).toEqual({
      name: 'around the corner',
      trans: ['在拐角处'],
    })

    expect(normalizeWord({ name: '', trans: ['empty'] })).toBeNull()
    expect(normalizeWord({ name: undefined, trans: ['missing'] })).toBeNull()
  })

  it('strips parentheses only for code dictionaries', () => {
    expect(normalizeWord({ name: 'Array.prototype.map()', trans: ['映射'] }, 'code')?.name).toBe('Array.prototype.map')
    expect(normalizeWord({ name: 'foo (bar)', trans: ['测试'] }, 'en')?.name).toBe('foo (bar)')
  })

  it('normalizes lists by filtering invalid entries', () => {
    const words = normalizeWordList([
      { name: 'cancel', trans: ['vt. 取消'] },
      { name: null, trans: ['broken'] },
      { name: 'koukyou', trans: ['prosperous'], notation: '好況(こうきょう)' },
    ])
    expect(words).toHaveLength(2)
    expect(words[1].notation).toBe('好況(こうきょう)')
  })

  it('compares words accurately with optional ignoreCase', () => {
    expect(compareWord('hello', '')).toBe(-1)
    expect(compareWord('hello', 'hel')).toBe(-1)
    expect(compareWord('hello', 'hello')).toBe(-2)
    expect(compareWord('hello', 'heL')).toBe(2)
    expect(compareWord('hello', 'heL', true)).toBe(-1)
    expect(compareWord('Hello', 'hello', true)).toBe(-2)
    expect(compareWord('hello', 'hello!')).toBe(5)
  })

  it('formats translation with Japanese notation without duplicating it (Issue #79)', () => {
    expect(
      formatTranslationText({
        name: 'koukyou',
        trans: ['prosperous conditions'],
        notation: '好況(こうきょう)',
      }),
    ).toBe('好況(こうきょう)  prosperous conditions')

    expect(
      formatTranslationText({
        name: 'koukyou',
        trans: ['好況(こうきょう)', 'prosperous'],
        notation: '好況(こうきょう)',
      }),
    ).toBe('好況(こうきょう); prosperous')
  })

  it('shuffles array without mutating input or losing elements', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8]
    const shuffled = shuffleArray(input, () => 0.25)
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect([...shuffled].sort((a, b) => a - b)).toEqual(input)
  })

  it('escapes Markdown links, formatting, newlines, and optional VS Code codicons safely', () => {
    const escaped = escapeMarkdown('[click](https://evil.test)\n$(terminal) *bold* `code`')
    expect(escaped).not.toContain('\n')
    expect(escaped).toContain('\\[click\\]\\(https://evil\\.test\\)')
    expect(escaped).toContain('$\\(terminal\\)')
    expect(escaped).toContain('\\*bold\\*')
    expect(escaped).toContain('\\`code\\`')
    expect(escapeMarkdown('$(terminal)', true)).toBe('\\\\$\\(terminal\\)')
  })

  it('matches Japanese romaji with mixed Hepburn, Kunrei-shiki, and nasal nn/n variants', () => {
    expect(matchRomajiInput('shinbun', 'si')).toBe('sinbun')
    expect(matchRomajiInput('shinbun', 'sinbun')).toBe('sinbun')
    expect(matchRomajiInput('shinbun', 'shinnbun')).toBe('shinnbun')
    expect(matchRomajiInput('tsuchi', 'tuti')).toBe('tuti')
    expect(matchRomajiInput('tsuchi', 'tuchi')).toBe('tuchi')
    expect(matchRomajiInput('fujisan', 'huzisan')).toBe('huzisan')
    expect(matchRomajiInput("kan'i", 'kanni')).toBe('kanni')
    expect(matchRomajiInput("kan'i", "kan'i")).toBe("kan'i")
    expect(matchRomajiInput("kan'i", 'kani')).toBeNull()
    expect(matchRomajiInput("min'na", 'minna')).toBe('minna')
    expect(matchRomajiInput("min'na", 'minnna')).toBe('minnna')
    expect(matchRomajiInput('matcha', 'mattya')).toBe('mattya')
    expect(matchRomajiInput('matcha', 'maccha')).toBe('maccha')
    expect(matchRomajiInput('shinbun', 'sx')).toBeNull()
    expect(matchRomajiInput('Shinbun', 'si', false)).toBeNull()
    expect(matchRomajiInput('Shinbun', 'Si', false)).toBe('Sinbun')
    expect(matchRomajiInput('Shinbun', 'si', true)).toBe('Sinbun')
    // Title-case & uppercase nasal case-sensitivity checks (ignoreCase = false)
    expect(matchRomajiInput('Nnba', 'nba', false)).toBeNull()
    expect(matchRomajiInput('Nnba', 'Nba', false)).toBe('Nba')
    expect(matchRomajiInput('Nba', 'Nnba', false)).toBe('Nnba')
    expect(matchRomajiInput("N'a", 'Nna', false)).toBe('Nna')
    expect(matchRomajiInput("N'A", 'NNA', false)).toBe('NNA')
    expect(matchRomajiInput('NNBA', 'NBA', false)).toBe('NBA')

    expect(compareRomajiWord('shinbun', 'si')).toEqual({ result: -1, matchedSpelling: 'sinbun' })
    expect(compareRomajiWord('shinbun', 'sinbun')).toEqual({ result: -2, matchedSpelling: 'sinbun' })
    expect(compareRomajiWord('shinbun', 'sx')).toEqual({ result: 1, matchedSpelling: null })

    expect(getOptionalTrailingNasal('shinbun', 'shinnbun', false)).toBe('n')
    expect(getOptionalTrailingNasal('HON', 'HON', false)).toBe('N')
    expect(getOptionalTrailingNasal('honn', 'honn', false)).toBeNull()
    expect(getOptionalTrailingNasal('tsukue', 'tsukue', false)).toBeNull()
  })
})
