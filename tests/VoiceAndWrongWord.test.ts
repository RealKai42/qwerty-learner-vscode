import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioPlayer } from '../src/audio/AudioPlayer'
import { VoiceService } from '../src/audio/VoiceService'
import { expandHomePath } from '../src/dicts/DictCatalog'
import { shouldIgnoreDocumentScheme } from '../src/input/schemeFilter'
import { WrongWordStore } from '../src/storage/WrongWordStore'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qwerty-misc-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('WrongWordStore', () => {
  it('persists, sorts by wrong count, handles phrases with spaces, and exports markdown (Issue #81)', async () => {
    const dir = makeTempDir()
    const store = new WrongWordStore(dir)

    store.record({ name: 'outdoor swimming pool', trans: ['露天游泳池'], usphone: 'puːl' }, 'ielts', 'IELTS')
    store.record({ name: 'ephemeral', trans: ['adj. 短暂的 | 朝生暮死的'] }, 'gre', 'GRE')
    store.record({ name: 'ephemeral', trans: ['adj. 短暂的 | 朝生暮死的'] }, 'gre', 'GRE')
    await store.save()

    // Reload from disk in a fresh instance
    const reloaded = new WrongWordStore(dir)
    const list = reloaded.list()
    expect(list).toHaveLength(2)
    expect(list[0].name).toBe('ephemeral')
    expect(list[0].wrongCount).toBe(2)
    expect(list[1].name).toBe('outdoor swimming pool')
    expect(list[1].wrongCount).toBe(1)

    const md = reloaded.formatAsMarkdown()
    expect(md).toContain('**ephemeral**')
    expect(md).toContain('**outdoor swimming pool**')
    expect(md).toContain('adj. 短暂的 \\| 朝生暮死的')

    // Preserving source dict when practicing in wrong-words mode + avoiding homophone collision
    reloaded.record(
      { name: 'ephemeral', trans: ['adj. 短暂的 | 朝生暮死的'], language: 'en' },
      '__wrong_words__',
      '错词本复习',
      'en',
      { preserveSource: true },
    )
    const updatedEphemeral = reloaded.list().find((r) => r.name === 'ephemeral')
    expect(updatedEphemeral?.wrongCount).toBe(3)
    expect(updatedEphemeral?.dictId).toBe('gre')
    expect(updatedEphemeral?.dictName).toBe('GRE')

    // Japanese homophones with different notations do not overwrite each other
    reloaded.record({ name: 'koukyou', trans: ['好景气'], notation: '好況(こうきょう)' }, 'jp1', 'JLPT N1\n新版', 'romaji')
    reloaded.record({ name: 'koukyou', trans: ['公共'], notation: '公共(こうきょう)' }, 'jp1', 'JLPT N1\n新版', 'romaji')
    expect(reloaded.size()).toBe(4)
    expect(reloaded.formatAsMarkdown()).not.toContain('JLPT N1\n新版')

    // Serialized record + clear does not resurrect cleared records
    reloaded.record({ name: 'temp', trans: ['临时'] }, 'cet4', 'CET-4', 'en')
    await reloaded.clear()
    const afterClear = new WrongWordStore(dir)
    expect(afterClear.size()).toBe(0)
  })
})

describe('DictCatalog expandHomePath', () => {
  it('expands ~/ and ~\\ using os.homedir() without mis-expanding ~foo', () => {
    expect(expandHomePath('~')).toBe(os.homedir())
    expect(expandHomePath('~/my-dicts')).toBe(path.join(os.homedir(), 'my-dicts'))
    expect(expandHomePath('~\\my-dicts')).toBe(path.join(os.homedir(), 'my-dicts'))
    expect(expandHomePath('~foo/bar')).toBe('~foo/bar')
  })
})

describe('VoiceService', () => {
  it('caches MP3 audio on disk, rejects HTML errors, and falls back from Japanese notation to romaji', async () => {
    const dir = makeTempDir()
    const playedFiles: string[] = []
    const fakePlayer = {
      playVoice: (filePath: string) => playedFiles.push(filePath),
      stopVoice: vi.fn(),
      playKey: vi.fn(),
      dispose: vi.fn(),
    } as unknown as AudioPlayer

    const mp3Payload = Buffer.alloc(512, 0x49)
    const fetchSpy = vi.fn(async (url: string | URL | Request) => {
      const s = String(url)
      if (s.includes(encodeURIComponent('ラケット'))) {
        return new Response('<html>not found</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      return new Response(mp3Payload, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      })
    })
    const mockFetch = fetchSpy as unknown as typeof fetch

    const voice = new VoiceService(dir, fakePlayer, 50, mockFetch)
    await voice.play({ name: 'raketto', trans: ['球拍'], notation: 'ラケット' }, 'romaji', 'us')

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(playedFiles).toHaveLength(1)
    expect(fs.existsSync(playedFiles[0])).toBe(true)

    fetchSpy.mockClear()
    await voice.play({ name: 'cancel', trans: ['取消'] }, 'en', 'us')
    await voice.play({ name: 'cancel', trans: ['取消'] }, 'en', 'us')
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // clearCache() while a download is in-flight clears inFlight so a subsequent play succeeds cleanly
    let releaseStale!: (res: Response) => void
    let markFirstFetchStarted!: () => void
    const firstFetchStarted = new Promise<void>((resolve) => {
      markFirstFetchStarted = resolve
    })
    let callNum = 0
    const raceFetch = vi.fn(() => {
      callNum += 1
      if (callNum === 1) {
        markFirstFetchStarted()
        return new Promise<Response>((resolve) => {
          releaseStale = resolve
        })
      }
      return Promise.resolve(new Response(mp3Payload, { status: 200, headers: { 'content-type': 'audio/mpeg' } }))
    })
    const racePlayed: string[] = []
    const racePlayer = {
      playVoice: (filePath: string) => racePlayed.push(filePath),
      stopVoice: vi.fn(),
      playKey: vi.fn(),
      dispose: vi.fn(),
    } as unknown as AudioPlayer

    const raceVoice = new VoiceService(dir, racePlayer, 50, raceFetch as unknown as typeof fetch)
    const stalePlay = raceVoice.play({ name: 'ephemeral', trans: ['短暂的'] }, 'en', 'us')
    await firstFetchStarted
    await raceVoice.clearCache()
    await raceVoice.play({ name: 'ephemeral', trans: ['短暂的'] }, 'en', 'us')
    releaseStale(new Response(mp3Payload, { status: 200, headers: { 'content-type': 'audio/mpeg' } }))
    await stalePlay
    expect(racePlayed).toHaveLength(1)
  })
})

describe('InputInterceptor scheme filter', () => {
  it('allows Jupyter notebook cells (.ipynb, Issue #85) while ignoring non-editor schemes', () => {
    expect(shouldIgnoreDocumentScheme('file')).toBe(false)
    expect(shouldIgnoreDocumentScheme('untitled')).toBe(false)
    expect(shouldIgnoreDocumentScheme('vscode-notebook-cell')).toBe(false)
    expect(shouldIgnoreDocumentScheme('vscode-remote')).toBe(false)
    expect(shouldIgnoreDocumentScheme('vscode-userdata')).toBe(true)
    expect(shouldIgnoreDocumentScheme('output')).toBe(true)
    expect(shouldIgnoreDocumentScheme('git')).toBe(true)
  })
})
