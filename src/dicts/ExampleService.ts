import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { LanguageType, Word, WordExample, WordNote } from '../typings'

const FETCH_TIMEOUT_MS = 15000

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

/**
 * Bold the practiced word (or its inflected form) inside an English example sentence.
 */
export function highlightWordInSentence(sentence: string, word: string, form?: string): string {
  const target = (form || word).trim()
  if (!target || !sentence) return sentence
  const isAsciiWord = /^[A-Za-z][A-Za-z0-9'\- ]*$/.test(target)
  const pattern = isAsciiWord
    ? new RegExp(`\\b(${escapeRegExp(target)})\\b`, 'i')
    : new RegExp(`(${escapeRegExp(target)})`, 'i')
  return sentence.replace(pattern, '**$1**')
}

/**
 * Lazily downloads and caches Qwerty Learner's example sentences and AI collocations/memory tips
 * from CDN/GitHub, surfacing them inside StatusBar hover tooltips with zero UI bloat.
 */
export class ExampleService {
  private readonly cacheDir: string
  private readonly fetchImpl: FetchLike

  private enExamples: Record<string, WordExample> | null = null
  private enNotes: Record<string, WordNote> | null = null
  private jaEntries: Record<string, JaEntry> | null = null

  private readonly inFlight = new Map<string, Promise<unknown>>()
  private readonly failedFiles = new Set<string>()

  constructor(storageDir: string, fetchImpl: FetchLike = fetch) {
    this.cacheDir = path.join(storageDir, 'examples')
    this.fetchImpl = fetchImpl
  }

  public lookup(word: Word, language: LanguageType): WordEnrichment {
    if (language === 'romaji' || language === 'ja') {
      if (!this.jaEntries) return {}
      const key = `${word.name.trim()}\t${(word.notation ?? '').trim()}`
      const entry = this.jaEntries[key]
      if (!entry) return {}
      return {
        ...(entry.ja && entry.zh ? { example: { en: '', ja: entry.ja, zh: entry.zh } } : {}),
        ...(entry.c?.length || entry.m ? { note: { c: entry.c, m: entry.m } } : {}),
      }
    }

    if (language === 'en' || language === 'code') {
      const name = word.name.trim()
      const lower = name.toLowerCase()
      const example = this.enExamples?.[name] ?? this.enExamples?.[lower]
      const note = this.enNotes?.[lower] ?? this.enNotes?.[name]
      return {
        ...(example ? { example } : {}),
        ...(note ? { note } : {}),
      }
    }

    return {}
  }

  /**
   * Kick off non-blocking background fetch for the given language if not yet loaded.
   * Calls `onLoaded` whenever new data becomes available in memory.
   */
  public ensureLoaded(
    language: LanguageType,
    sources: string[] = DEFAULT_EXAMPLE_SOURCES,
    onLoaded?: () => void,
  ): void {
    if (language === 'romaji' || language === 'ja') {
      if (this.jaEntries || this.failedFiles.has('ja.json')) return
      void this.loadJsonFile<Record<string, JaEntry>>('ja.json', sources).then((data) => {
        if (data) {
          this.jaEntries = data
          onLoaded?.()
        }
      })
      return
    }

    if (language === 'en' || language === 'code') {
      if (!this.enExamples && !this.failedFiles.has('en.json')) {
        void this.loadJsonFile<Record<string, WordExample>>('en.json', sources).then((data) => {
          if (data) {
            this.enExamples = data
            onLoaded?.()
          }
        })
      }
      if (!this.enNotes && !this.failedFiles.has('notes.json')) {
        void this.loadJsonFile<Record<string, WordNote>>('notes.json', sources).then((data) => {
          if (data) {
            this.enNotes = data
            onLoaded?.()
          }
        })
      }
    }
  }

  public async clearCache(): Promise<void> {
    this.enExamples = null
    this.enNotes = null
    this.jaEntries = null
    this.failedFiles.clear()
    try {
      await fsp.rm(this.cacheDir, { recursive: true, force: true })
    } catch {
      // Ignore
    }
  }

  private async loadJsonFile<T extends Record<string, unknown>>(
    fileName: string,
    sources: string[],
  ): Promise<T | null> {
    const existing = this.inFlight.get(fileName)
    if (existing) {
      return (await existing) as T | null
    }

    const task = this.fetchOrReadCache<T>(fileName, sources).finally(() => {
      this.inFlight.delete(fileName)
    })
    this.inFlight.set(fileName, task)
    return task
  }

  private async fetchOrReadCache<T extends Record<string, unknown>>(
    fileName: string,
    sources: string[],
  ): Promise<T | null> {
    const cachePath = path.join(this.cacheDir, fileName)

    // 1. Disk cache hit (instant, offline)
    if (fs.existsSync(cachePath)) {
      try {
        const text = await fsp.readFile(cachePath, 'utf8')
        const parsed = JSON.parse(text)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as T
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
        const text = await this.fetchText(url)
        const parsed = JSON.parse(text)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          continue
        }
        await this.writeAtomic(cachePath, text)
        return parsed as T
      } catch {
        // Try next mirror
      }
    }

    this.failedFiles.add(fileName)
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

  private async writeAtomic(filePath: string, content: string): Promise<void> {
    await fsp.mkdir(path.dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
    await fsp.writeFile(tmpPath, content, 'utf8')
    await fsp.rename(tmpPath, filePath)
  }
}
