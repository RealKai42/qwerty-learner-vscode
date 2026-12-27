import { LanguageType, RawWord, Word } from '../typings'
import { matchRomajiInput } from './kana'

/**
 * Strip control chars and newlines so VS Code StatusBarItems never misalign (Issue #56).
 */
export function sanitizeStatusBarText(text: string): string {
  return text.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

/**
 * Normalize a raw JSON word record safely.
 * Handles legacy/dirty dicts where `trans` may be a string, contain null/newlines, or be missing.
 */
export function normalizeWord(raw: RawWord, language?: LanguageType): Word | null {
  if (!raw || typeof raw.name !== 'string') return null

  let name = raw.name.replace(/[\r\n\t]+/g, ' ').trim()
  if (!name) return null

  // Code API dictionaries sometimes include parentheses like "foo()" that editor extensions intercept
  if (language === 'code') {
    name = name.replace(/[()]/g, '')
    if (!name) return null
  }

  let transList: string[] = []
  if (Array.isArray(raw.trans)) {
    transList = raw.trans
      .filter((item): item is string => typeof item === 'string')
      .map((item) => sanitizeStatusBarText(item))
      .filter((item) => item.length > 0)
  } else if (typeof raw.trans === 'string') {
    const cleaned = sanitizeStatusBarText(raw.trans)
    if (cleaned) transList = [cleaned]
  }

  const usphone = typeof raw.usphone === 'string' ? sanitizeStatusBarText(raw.usphone) : undefined
  const ukphone = typeof raw.ukphone === 'string' ? sanitizeStatusBarText(raw.ukphone) : undefined
  const notation = typeof raw.notation === 'string' ? sanitizeStatusBarText(raw.notation) : undefined

  return {
    name,
    trans: transList,
    ...(usphone ? { usphone } : {}),
    ...(ukphone ? { ukphone } : {}),
    ...(notation ? { notation } : {}),
  }
}

export function normalizeWordList(rawList: unknown, language?: LanguageType): Word[] {
  if (!Array.isArray(rawList)) return []
  const result: Word[] = []
  for (const item of rawList) {
    const normalized = normalizeWord(item as RawWord, language)
    if (normalized) result.push(normalized)
  }
  return result
}

/**
 * Compare target word with user's current input prefix.
 * Returns:
 *   -2: exact complete match
 *   -1: valid prefix, not yet finished
 *   >= 0: index of the first mismatched character
 */
export function compareWord(target: string, input: string, ignoreCase = false): number {
  const lhs = ignoreCase ? target.toLowerCase() : target
  const rhs = ignoreCase ? input.toLowerCase() : input

  for (let i = 0; i < lhs.length; i++) {
    if (i < rhs.length) {
      if (lhs[i] !== rhs[i]) {
        return i
      }
    } else {
      return -1
    }
  }
  return rhs.length > lhs.length ? lhs.length : -2
}

/**
 * Compare Japanese romaji word allowing mixed Hepburn / Kunrei-shiki / `nn` spellings.
 * Designed for single-character incremental typing: on mismatch, `result` returns
 * `Math.max(0, input.length - 1)` (the newly appended character index).
 */
export function compareRomajiWord(
  target: string,
  input: string,
  ignoreCase = false,
): { result: number; matchedSpelling: string | null } {
  const matched = matchRomajiInput(target, input, ignoreCase)
  if (matched === null) {
    return { result: Math.max(0, input.length - 1), matchedSpelling: null }
  }
  if (input.length === matched.length) {
    return { result: -2, matchedSpelling: matched }
  }
  return { result: -1, matchedSpelling: matched }
}

/**
 * If a completed romaji word ended in a single terminal nasal `n` whose `nn` variant is also valid
 * (e.g., `shinbun` -> `shinbunn`), returns the optional trailing nasal character (`'n'` or `'N'`),
 * so the typing flow can gracefully absorb a user's habitual second `n` instead of leaking it
 * into the next word or repetition.
 */
export function getOptionalTrailingNasal(
  target: string,
  completedInput: string,
  ignoreCase = false,
): string | null {
  if (matchRomajiInput(target, `${completedInput}n`, ignoreCase) !== null) {
    return 'n'
  }
  if (!ignoreCase && matchRomajiInput(target, `${completedInput}N`, false) !== null) {
    return 'N'
  }
  return null
}

/**
 * Unbiased Fisher-Yates shuffle returning a new array.
 */
export function shuffleArray<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const copy = items.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = copy[i]
    copy[i] = copy[j]
    copy[j] = tmp
  }
  return copy
}

/**
 * Format translation line for StatusBar, including Japanese notation when present (Issue #79 / PR #75).
 */
export function formatTranslationText(word: Word): string {
  const transText = word.trans.join('; ')
  if (word.notation && !transText.includes(word.notation)) {
    return transText ? `${word.notation}  ${transText}` : word.notation
  }
  return transText
}

/**
 * Escape Markdown metacharacters so remote dictionary, example, or note text can never inject links
 * or break formatting inside MarkdownString tooltips.
 * Set `escapeCodicons = true` only when rendering inside a MarkdownString with `supportThemeIcons = true`.
 */
export function escapeMarkdown(text: string, escapeCodicons = false): string {
  const escaped = text.replace(/[\r\n]+/g, ' ').replace(/([\\`*_{}[\]()#+\-.!|>~<])/g, '\\$1')
  return escapeCodicons ? escaped.replace(/\$\\\(/g, '\\\\$\\(') : escaped
}
