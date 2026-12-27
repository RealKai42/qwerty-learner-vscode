import crypto from 'crypto'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { normalizeWordList } from '../core/wordUtils'
import { DictionaryResource, Word } from '../typings'

const FETCH_TIMEOUT_MS = 12000

export const DEFAULT_DICT_SOURCES = [
  'https://qwerty.kaiyi.cool/dicts',
  'https://cdn.jsdelivr.net/gh/RealKai42/qwerty-learner@master/public/dicts',
  'https://raw.githubusercontent.com/RealKai42/qwerty-learner/master/public/dicts',
]

export type FetchLike = typeof fetch

export class DictManager {
  private readonly bundledDir: string
  private readonly cacheDir: string
  private readonly fetchImpl: FetchLike
  private readonly memoryCache = new Map<string, Word[]>()
  private cacheGeneration = 0

  constructor(extensionPath: string, storageDir: string, fetchImpl: FetchLike = fetch) {
    this.bundledDir = path.join(extensionPath, 'assets', 'dicts')
    this.cacheDir = path.join(storageDir, 'dicts')
    this.fetchImpl = fetchImpl
  }

  public isCached(dict: DictionaryResource): boolean {
    if (dict.isCustom) return fs.existsSync(dict.url)
    return fs.existsSync(this.getCachePath(dict.url)) || fs.existsSync(this.getBundledPath(dict.url))
  }

  public isDownloaded(dict: DictionaryResource): boolean {
    if (dict.isCustom) return true
    return fs.existsSync(this.getCachePath(dict.url))
  }

  /**
   * Synchronously read a locally available dictionary without any network I/O.
   * Priority: custom local file -> downloaded disk cache (preserves refreshed dicts) -> bundled fallback.
   * Returns null if the dictionary must be downloaded online.
   */
  public loadLocalSync(dict: DictionaryResource): Word[] | null {
    const cacheKey = `${dict.id}:${dict.url}`
    if (this.memoryCache.has(cacheKey)) {
      return this.memoryCache.get(cacheKey)!
    }

    const candidates = dict.isCustom
      ? [dict.url]
      : [this.getCachePath(dict.url), this.getBundledPath(dict.url)]

    for (const filePath of candidates) {
      if (!fs.existsSync(filePath)) continue
      try {
        const raw = fs.readFileSync(filePath, 'utf8')
        const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''))
        const words = normalizeWordList(parsed, dict.language)
        if (words.length > 0) {
          this.memoryCache.set(cacheKey, words)
          return words
        }
      } catch {
        // Corrupt file — try next fallback candidate
      }
    }
    return null
  }

  public async loadDict(
    dict: DictionaryResource,
    sources: string[] = DEFAULT_DICT_SOURCES,
    options: { forceRefresh?: boolean } = {},
  ): Promise<Word[]> {
    const cacheKey = `${dict.id}:${dict.url}`
    if (!options.forceRefresh && this.memoryCache.has(cacheKey)) {
      return this.memoryCache.get(cacheKey)!
    }

    if (dict.isCustom) {
      const words = await this.readJsonWords(dict.url, dict.language)
      this.memoryCache.set(cacheKey, words)
      return words
    }

    const cachePath = this.getCachePath(dict.url)
    const bundledPath = this.getBundledPath(dict.url)

    // 1. Prefer cached downloaded version unless forceRefresh
    if (!options.forceRefresh && fs.existsSync(cachePath)) {
      try {
        const words = await this.readJsonWords(cachePath, dict.language)
        if (words.length > 0) {
          this.memoryCache.set(cacheKey, words)
          return words
        }
      } catch {
        // Corrupt cache file — fall through to re-download
      }
    }

    // 2. If bundled offline dictionary exists and we are not force-refreshing, use it immediately
    if (!options.forceRefresh && fs.existsSync(bundledPath)) {
      const words = await this.readJsonWords(bundledPath, dict.language)
      if (words.length > 0) {
        this.memoryCache.set(cacheKey, words)
        return words
      }
    }

    // 3. On-demand download with multi-source fallback
    const effectiveSources = sources.length > 0 ? sources : DEFAULT_DICT_SOURCES
    const gen = this.cacheGeneration
    let lastError: Error | null = null

    for (const base of effectiveSources) {
      const normalizedBase = base.replace(/\/+$/, '')
      const encodedFile = dict.url
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/')
      const url = `${normalizedBase}/${encodedFile}`

      try {
        const rawText = await this.fetchText(url)
        const parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''))
        const words = normalizeWordList(parsed, dict.language)
        if (words.length === 0) {
          throw new Error(`Empty or invalid word list returned from ${url}`)
        }

        if (gen === this.cacheGeneration) {
          await this.writeAtomic(cachePath, rawText, gen)
          if (gen === this.cacheGeneration) {
            this.memoryCache.set(cacheKey, words)
          }
        }
        return words
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err))
      }
    }

    // 4. Final offline fallback (in case forceRefresh failed while offline)
    for (const fallbackPath of [cachePath, bundledPath]) {
      if (fs.existsSync(fallbackPath)) {
        try {
          const words = await this.readJsonWords(fallbackPath, dict.language)
          if (words.length > 0) {
            this.memoryCache.set(cacheKey, words)
            return words
          }
        } catch {
          // Ignore
        }
      }
    }

    throw new Error(`无法加载词典「${dict.name}」：${lastError?.message ?? '请检查网络连接'}`)
  }

  public async clearCache(): Promise<void> {
    this.cacheGeneration += 1
    this.memoryCache.clear()
    try {
      await fsp.rm(this.cacheDir, { recursive: true, force: true })
    } catch {
      // Ignore
    }
  }

  private getCachePath(relativeUrl: string): string {
    const safeName = relativeUrl.replace(/[^a-zA-Z0-9._-]/g, '_')
    return path.join(this.cacheDir, safeName)
  }

  private getBundledPath(relativeUrl: string): string {
    return path.join(this.bundledDir, path.basename(relativeUrl))
  }

  private async readJsonWords(filePath: string, language: DictionaryResource['language']): Promise<Word[]> {
    const raw = await fsp.readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''))
    return normalizeWordList(parsed, language)
  }

  private async fetchText(url: string): Promise<string> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    try {
      const res = await this.fetchImpl(url, { signal: controller.signal })
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} (${url})`)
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
