import crypto from 'crypto'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { LanguageType, Word, WordExample, WordNote } from '../typings'

const FETCH_TIMEOUT_MS = 15000
const RETRY_COOLDOWN_MS = 60_000

export const DEFAULT_EXAMPLE_SOURCES = [
  'https://cdn.jsdelivr.net/gh/RealKai42/qwerty-learner@master/examples',
  'https://raw.githubusercontent.com/RealKai42/qwerty-learner/master/examples',
]

export interface WordEnrichment {
  example?: WordExample
  note?: WordNote
}

interface JaEntry {
  ja?: string
  zh?: string
  c?: [string, string][]
  m?: string
}

export type FetchLike = typeof fetch

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function toNullProtoMap<T>(obj: Record<string, unknown>): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, obj)
}

function buildLowerIndex(map: Record<string, unknown>): Record<string, unknown> {
  const lowerMap = Object.create(null) as Record<string, unknown>
  for (const key of Object.keys(map)) {
    const lower = key.toLowerCase()
    if (lower !== key && !Object.hasOwn(map, lower) && !Object.hasOwn(lowerMap, lower)) {
      lowerMap[lower] = map[key]
    }
  }
  return lowerMap
}

function sanitizeCollocations(value: unknown): [string, string][] | undefined {
  if (!Array.isArray(value)) return undefined
  const valid: [string, string][] = []
  for (const item of value) {
    if (
      Array.isArray(item) &&
      item.length >= 2 &&
      typeof item[0] === 'string' &&
      typeof item[1] === 'string' &&
      item[0].trim().length > 0 &&
      item[1].trim().length > 0
    ) {
      valid.push([item[0].trim(), item[1].trim()])
    }
  }
  return valid.length > 0 ? valid : undefined
}

function parseExampleForm(rawForm: unknown): string | string[] | undefined {
  if (typeof rawForm === 'string') {
    const trimmed = rawForm.trim()
    return trimmed ? trimmed : undefined
  }
  if (Array.isArray(rawForm)) {
    const parts = rawForm
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
    return parts.length > 0 ? parts : undefined
  }
  return undefined
}

function parseWordExample(raw: unknown): WordExample | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (typeof obj.en !== 'string' || typeof obj.zh !== 'string') return undefined
  if (!obj.en.trim() || !obj.zh.trim()) return undefined
  const form = parseExampleForm(obj.form)
  return {
    en: obj.en,
    zh: obj.zh,
    ...(form !== undefined ? { form } : {}),
  }
}

/** Normalize Chinese meanings so part-of-speech labels and punctuation do not block matching. */
function meaningKey(trans: readonly string[] | undefined): string {
  const text = (trans ?? []).join('；')
  return text.replace(/[^\u4e00-\u9fff]/g, '') || text.trim()
}

function parsePhraseExample(raw: unknown, trans: readonly string[] | undefined): WordExample | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const key = meaningKey(trans)
  if (key && Array.isArray(obj.other)) {
    for (const candidate of obj.other) {
      if (!candidate || typeof candidate !== 'object') continue
      const item = candidate as Record<string, unknown>
      if (
        Array.isArray(item.for) &&
        item.for.some((text) => typeof text === 'string' && meaningKey([text]) === key)
      ) {
        // Explicit match in `other` takes precedence even when it intentionally omits `en`/`zh` (negative override)
        return parseWordExample(item)
      }
    }
  }
  return parseWordExample(obj)
}

function parseWordNote(raw: unknown): WordNote | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const c = sanitizeCollocations(obj.c)
  const m = typeof obj.m === 'string' && obj.m.trim() ? obj.m.trim() : undefined
  if (!c && !m) return undefined
  return { ...(c ? { c } : {}), ...(m ? { m } : {}) }
}

function buildHighlightRegex(piece: string): RegExp {
  const isAsciiWord = /^[A-Za-z0-9](?:[A-Za-z0-9'\- ]*[A-Za-z0-9])?$/.test(piece)
  return isAsciiWord
    ? new RegExp(`\\b(${escapeRegExp(piece)})\\b`, 'gi')
    : new RegExp(`(${escapeRegExp(piece)})`, 'gi')
}

/**
 * Bold the practiced word (or its inflected / split-phrase form) inside an English example sentence.
 * Optionally applies an escaper (e.g. `escapeMarkdown`) to each segment around and inside the match
 * so Markdown injection is impossible even when the target word contains punctuation.
 */
export function highlightWordInSentence(
  sentence: string,
  word: string,
  form?: string | string[],
  escapeSegment: (s: string) => string = (s) => s,
): string {
  if (!sentence) return ''
  const pieces = Array.isArray(form)
    ? form.map((p) => p.trim()).filter((p) => p.length > 0)
    : [(form || word).trim()].filter((p) => p.length > 0)
  if (pieces.length === 0) return escapeSegment(sentence)

  const matches: { start: number; end: number }[] = []
  let cursor = 0
  for (const piece of pieces) {
    const re = buildHighlightRegex(piece)
    re.lastIndex = cursor
    const match = re.exec(sentence)
    if (!match) {
      return escapeSegment(sentence)
    }
    const start = match.index
    const end = start + match[0].length
    matches.push({ start, end })
    cursor = end
  }

  let output = ''
  let pos = 0
  for (const { start, end } of matches) {
    output += `${escapeSegment(sentence.slice(pos, start))}**${escapeSegment(sentence.slice(start, end))}**`
    pos = end
  }
  output += escapeSegment(sentence.slice(pos))
  return output
}

/**
 * Lazily downloads and caches Qwerty Learner's example sentences and AI collocations/memory tips
 * from CDN/GitHub, surfacing them inside StatusBar hover tooltips with zero UI bloat.
 */
export class ExampleService {
  private readonly cacheDir: string
  private readonly fetchImpl: FetchLike

  private enExamples: Record<string, unknown> | null = null
  private enExamplesLower: Record<string, unknown> | null = null
  private enPhrases: Record<string, unknown> | null = null
  private enPhrasesLower: Record<string, unknown> | null = null
  private enNotes: Record<string, unknown> | null = null
  private jaEntries: Record<string, unknown> | null = null

  private readonly inFlight = new Map<string, Promise<unknown>>()
  private readonly pendingListeners = new Map<string, Set<() => void>>()
  private readonly failedAt = new Map<string, number>()
  private lastSourcesKey = ''
  private cacheGeneration = 0

  constructor(storageDir: string, fetchImpl: FetchLike = fetch) {
    this.cacheDir = path.join(storageDir, 'examples')
    this.fetchImpl = fetchImpl
  }

  public lookup(word: Word, language: LanguageType): WordEnrichment {
    if (language === 'romaji' || language === 'ja') {
      if (!this.jaEntries) return {}
      const key = `${word.name.trim()}\t${(word.notation ?? '').trim()}`
      if (!Object.hasOwn(this.jaEntries, key)) return {}
      const raw = this.jaEntries[key]
      if (!raw || typeof raw !== 'object') return {}
      const entry = raw as JaEntry
      const hasExample =
        typeof entry.ja === 'string' &&
        entry.ja.trim().length > 0 &&
        typeof entry.zh === 'string' &&
        entry.zh.trim().length > 0
      const note = parseWordNote(entry)
      return {
        ...(hasExample ? { example: { en: '', ja: entry.ja!, zh: entry.zh! } } : {}),
        ...(note ? { note } : {}),
      }
    }

    if (language === 'en' || language === 'code') {
      const name = word.name.trim()
      const lower = name.toLowerCase()

      let example: WordExample | undefined
      if (this.enExamples) {
        const rawExample = Object.hasOwn(this.enExamples, name)
          ? this.enExamples[name]
          : Object.hasOwn(this.enExamples, lower)
            ? this.enExamples[lower]
            : this.enExamplesLower && Object.hasOwn(this.enExamplesLower, lower)
              ? this.enExamplesLower[lower]
              : undefined
        example = parseWordExample(rawExample)
      }
      if (!example && this.enPhrases) {
        const rawPhrase = Object.hasOwn(this.enPhrases, name)
          ? this.enPhrases[name]
          : Object.hasOwn(this.enPhrases, lower)
            ? this.enPhrases[lower]
            : this.enPhrasesLower && Object.hasOwn(this.enPhrasesLower, lower)
              ? this.enPhrasesLower[lower]
              : undefined
        example = parsePhraseExample(rawPhrase, word.trans)
      }

      let note: WordNote | undefined
      if (this.enNotes) {
        const rawNote = Object.hasOwn(this.enNotes, lower)
          ? this.enNotes[lower]
          : Object.hasOwn(this.enNotes, name)
            ? this.enNotes[name]
            : undefined
        note = parseWordNote(rawNote)
      }

      return {
        ...(example ? { example } : {}),
        ...(note ? { note } : {}),
      }
    }

    return {}
  }

  /**
   * Kick off non-blocking background fetch for the given language if not yet loaded.
   * Deduplicates callbacks so rapid word switching does not stack redundant renders.
   */
  public ensureLoaded(
    language: LanguageType,
    sources: string[] = DEFAULT_EXAMPLE_SOURCES,
    onLoaded?: () => void,
  ): void {
    const sourcesKey = sources.join('|')
    if (sourcesKey !== this.lastSourcesKey) {
      this.lastSourcesKey = sourcesKey
      this.cacheGeneration += 1
      this.inFlight.clear()
      this.pendingListeners.clear()
      this.failedAt.clear()
    }

    if (language === 'romaji' || language === 'ja') {
      if (this.jaEntries || this.isInCooldown('ja.json')) return
      this.scheduleLoad('ja.json', sources, onLoaded, (data) => {
        this.jaEntries = data
      })
      return
    }

    if (language === 'en' || language === 'code') {
      if (!this.enExamples && !this.isInCooldown('en.json')) {
        this.scheduleLoad('en.json', sources, onLoaded, (data) => {
          this.enExamples = data
          this.enExamplesLower = buildLowerIndex(data)
        })
      }
      if (!this.enPhrases && !this.isInCooldown('phrases.json')) {
        this.scheduleLoad('phrases.json', sources, onLoaded, (data) => {
          this.enPhrases = data
          this.enPhrasesLower = buildLowerIndex(data)
        })
      }
      if (!this.enNotes && !this.isInCooldown('notes.json')) {
        this.scheduleLoad('notes.json', sources, onLoaded, (data) => {
          this.enNotes = data
        })
      }
    }
  }

  public async clearCache(): Promise<void> {
    this.cacheGeneration += 1
    this.inFlight.clear()
    this.enExamples = null
    this.enExamplesLower = null
    this.enPhrases = null
    this.enPhrasesLower = null
    this.enNotes = null
    this.jaEntries = null
    this.failedAt.clear()
    this.pendingListeners.clear()
    try {
      await fsp.rm(this.cacheDir, { recursive: true, force: true })
    } catch {
      // Ignore
    }
  }

  private isInCooldown(fileName: string): boolean {
    const ts = this.failedAt.get(fileName)
    if (ts === undefined) return false
    if (Date.now() - ts >= RETRY_COOLDOWN_MS) {
      this.failedAt.delete(fileName)
      return false
    }
    return true
  }

  private scheduleLoad(
    fileName: string,
    sources: string[],
    onLoaded: (() => void) | undefined,
    assign: (data: Record<string, unknown>) => void,
  ): void {
    if (onLoaded) {
      let set = this.pendingListeners.get(fileName)
      if (!set) {
        set = new Set()
        this.pendingListeners.set(fileName, set)
      }
      set.add(onLoaded)
    }

    if (this.inFlight.has(fileName)) return

    const gen = this.cacheGeneration
    const task = this.fetchOrReadCache(fileName, sources, gen)
      .then((data) => {
        if (gen !== this.cacheGeneration) return
        const listeners = this.pendingListeners.get(fileName)
        this.pendingListeners.delete(fileName)
        if (data) {
          assign(data)
          listeners?.forEach((cb) => cb())
        }
      })
      .finally(() => {
        if (this.inFlight.get(fileName) === task) {
          this.inFlight.delete(fileName)
        }
      })
    this.inFlight.set(fileName, task)
  }

  private async fetchOrReadCache(
    fileName: string,
    sources: string[],
    gen: number,
  ): Promise<Record<string, unknown> | null> {
    const cachePath = path.join(this.cacheDir, fileName)

    // 1. Disk cache hit (instant, offline)
    if (fs.existsSync(cachePath)) {
      try {
        const text = (await fsp.readFile(cachePath, 'utf8')).replace(/^\uFEFF/, '')
        const parsed = JSON.parse(text)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return toNullProtoMap(parsed as Record<string, unknown>)
        }
      } catch {
        // Corrupt cache — re-fetch
      }
    }

    // 2. Download from configured sources with fallback
    const effectiveSources = sources.length > 0 ? sources : DEFAULT_EXAMPLE_SOURCES
    for (const base of effectiveSources) {
      const url = `${base.replace(/\/+$/, '')}/${encodeURIComponent(fileName)}`
      try {
        const text = (await this.fetchText(url)).replace(/^\uFEFF/, '')
        const parsed = JSON.parse(text)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          continue
        }
        if (gen !== this.cacheGeneration) return null
        await this.writeAtomic(cachePath, text, gen)
        if (gen !== this.cacheGeneration) return null
        return toNullProtoMap(parsed as Record<string, unknown>)
      } catch {
        // Try next mirror
      }
    }

    if (gen === this.cacheGeneration) {
      this.failedAt.set(fileName, Date.now())
    }
    return null
  }

  private async fetchText(url: string): Promise<string> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    try {
      const res = await this.fetchImpl(url, { signal: controller.signal })
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`)
      }
      const ct = res.headers.get('content-type') ?? ''
      if (ct.includes('text/html')) {
        throw new Error('Unexpected HTML response')
      }
      return await res.text()
    } finally {
      clearTimeout(timer)
    }
  }

  private async writeAtomic(filePath: string, content: string, gen: number): Promise<void> {
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
    try {
      await fsp.mkdir(path.dirname(filePath), { recursive: true })
      await fsp.writeFile(tmpPath, content, 'utf8')
      if (gen !== this.cacheGeneration) {
        await fsp.unlink(tmpPath).catch(() => undefined)
        return
      }
      await fsp.rename(tmpPath, filePath)
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => undefined)
      throw err
    }
  }
}
