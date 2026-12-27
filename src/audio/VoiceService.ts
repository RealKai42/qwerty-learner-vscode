import crypto from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import { generateWordSoundSrc, resolvePronunciationType } from '../core/pronunciation'
import { LanguageType, PronunciationType, VoiceSetting, Word } from '../typings'
import { AudioPlayer } from './AudioPlayer'

const MIN_AUDIO_BYTES = 128
const FETCH_TIMEOUT_MS = 8000
const STALE_TMP_AGE_MS = 5 * 60 * 1000

export type FetchLike = typeof fetch

export class VoiceService {
  private readonly cacheDir: string
  private readonly audioPlayer: AudioPlayer
  private readonly fetchImpl: FetchLike
  private readonly inFlight = new Map<string, Promise<string | null>>()
  private playSeq = 0
  private cacheGeneration = 0
  private cacheLimitBytes: number
  private writesSincePrune = 0

  constructor(
    storageDir: string,
    audioPlayer: AudioPlayer,
    cacheLimitMB = 50,
    fetchImpl: FetchLike = fetch,
  ) {
    this.cacheDir = path.join(storageDir, 'audio-cache')
    this.audioPlayer = audioPlayer
    this.cacheLimitBytes = Math.max(5, cacheLimitMB) * 1024 * 1024
    this.fetchImpl = fetchImpl
  }

  public setCacheLimitMB(limitMB: number): void {
    const nextLimit = Math.max(5, limitMB) * 1024 * 1024
    const lowered = nextLimit < this.cacheLimitBytes
    this.cacheLimitBytes = nextLimit
    if (lowered) {
      void this.pruneCache()
    }
  }

  public async play(word: Word, language: LanguageType, voiceSetting: VoiceSetting): Promise<void> {
    const pron = resolvePronunciationType(language, voiceSetting)
    if (!pron) return

    const seq = ++this.playSeq
    const filePath = await this.resolveAudioFile(word, pron)
    if (!filePath || seq !== this.playSeq) return

    this.audioPlayer.playVoice(filePath)
  }

  public preload(word: Word | undefined, language: LanguageType, voiceSetting: VoiceSetting): void {
    if (!word) return
    const pron = resolvePronunciationType(language, voiceSetting)
    if (!pron) return
    void this.resolveAudioFile(word, pron)
  }

  public stop(): void {
    this.playSeq += 1
    this.audioPlayer.stopVoice()
  }

  public async clearCache(): Promise<void> {
    this.cacheGeneration += 1
    this.inFlight.clear()
    this.stop()
    try {
      await fs.rm(this.cacheDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 })
    } catch {
      // Ignore
    }
  }

  public async resolveAudioFile(word: Word, pron: PronunciationType): Promise<string | null> {
    const primaryUrl = generateWordSoundSrc(word.name, pron, word.notation)
    if (!primaryUrl) return null

    const primaryFile = await this.getOrDownload(primaryUrl, pron)
    if (primaryFile) return primaryFile

    // For Japanese romaji, retry without notation if Youdao rejected the notation spelling
    if (pron === 'romaji' && word.notation) {
      const fallbackUrl = generateWordSoundSrc(word.name, pron)
      if (fallbackUrl && fallbackUrl !== primaryUrl) {
        return this.getOrDownload(fallbackUrl, pron)
      }
    }

    return null
  }

  private async getOrDownload(url: string, pron: PronunciationType): Promise<string | null> {
    const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 16)
    const filePath = path.join(this.cacheDir, `${pron}_${hash}.mp3`)

    try {
      const stat = await fs.stat(filePath)
      if (stat.size >= MIN_AUDIO_BYTES) {
        const now = new Date()
        fs.utimes(filePath, now, now).catch(() => undefined)
        return filePath
      }
    } catch {
      // Cache miss
    }

    const existing = this.inFlight.get(url)
    if (existing) return existing

    const gen = this.cacheGeneration
    const task = this.downloadToCache(url, filePath, gen).finally(() => {
      if (this.inFlight.get(url) === task) {
        this.inFlight.delete(url)
      }
    })
    this.inFlight.set(url, task)
    return task
  }

  private async downloadToCache(url: string, filePath: string, gen: number): Promise<string | null> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`

    try {
      const res = await this.fetchImpl(url, { signal: controller.signal })
      if (!res.ok) return null

      const contentType = res.headers.get('content-type') ?? ''
      if (contentType.includes('text/html')) return null

      const arrayBuf = await res.arrayBuffer()
      if (arrayBuf.byteLength < MIN_AUDIO_BYTES) return null

      // If clearCache() ran while this download was in flight, do not repopulate disk cache
      if (gen !== this.cacheGeneration) return null

      await fs.mkdir(this.cacheDir, { recursive: true })
      await fs.writeFile(tmpPath, Buffer.from(arrayBuf))
      if (gen !== this.cacheGeneration) {
        await fs.unlink(tmpPath).catch(() => undefined)
        return null
      }
      await fs.rename(tmpPath, filePath)

      this.writesSincePrune += 1
      if (this.writesSincePrune >= 25) {
        this.writesSincePrune = 0
        void this.pruneCache()
      }
      return filePath
    } catch {
      await fs.unlink(tmpPath).catch(() => undefined)
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  public async pruneCache(): Promise<void> {
    try {
      const names = await fs.readdir(this.cacheDir)
      const files: { filePath: string; size: number; mtimeMs: number }[] = []
      const now = Date.now()
      let totalSize = 0

      for (const name of names) {
        const filePath = path.join(this.cacheDir, name)
        try {
          const stat = await fs.stat(filePath)
          if (name.endsWith('.tmp')) {
            if (now - stat.mtimeMs > STALE_TMP_AGE_MS) {
              await fs.unlink(filePath).catch(() => undefined)
            }
            continue
          }
          if (!name.endsWith('.mp3')) continue
          files.push({ filePath, size: stat.size, mtimeMs: stat.mtimeMs })
          totalSize += stat.size
        } catch {
          // Ignore deleted/unreadable entry
        }
      }

      if (totalSize <= this.cacheLimitBytes) return

      const targetSize = Math.floor(this.cacheLimitBytes * 0.8)
      files.sort((a, b) => a.mtimeMs - b.mtimeMs)
      for (const file of files) {
        if (totalSize <= targetSize) break
        try {
          await fs.unlink(file.filePath)
          totalSize -= file.size
        } catch {
          // Ignore
        }
      }
    } catch {
      // Ignore missing cache dir
    }
  }
}
