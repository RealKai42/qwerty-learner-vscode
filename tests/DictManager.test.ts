import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DictCatalog } from '../src/dicts/DictCatalog'
import { DictManager } from '../src/dicts/DictManager'
import { DictionaryResource } from '../src/typings'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qwerty-dict-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('DictManager & DictCatalog', () => {
  it('fetches dictionary on demand with multi-source fallback and caches locally for offline use', async () => {
    const extDir = makeTempDir()
    const storageDir = makeTempDir()

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url)
      if (target.startsWith('https://primary.test')) {
        return new Response('unavailable', { status: 503 })
      }
      return new Response(
        JSON.stringify([{ name: 'abandon', trans: ['vt. 放弃'], usphone: "ə'bændən" }]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as unknown as typeof fetch

    const manager = new DictManager(extDir, storageDir, mockFetch)
    const dict: DictionaryResource = {
      id: 'duolingo-b1',
      name: '多邻国分级词汇 B1',
      description: 'B1',
      category: '国际考试',
      tags: ['多邻国'],
      url: 'Duolingo_Vocabulary_B1.json',
      length: 1,
      language: 'en',
      languageCategory: 'en',
    }

    expect(manager.isCached(dict)).toBe(false)

    const words = await manager.loadDict(dict, ['https://primary.test/dicts', 'https://mirror.test/dicts'])
    expect(words).toHaveLength(1)
    expect(words[0].name).toBe('abandon')
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(manager.isCached(dict)).toBe(true)

    // New manager instance with failing network still loads from disk cache offline
    const offlineFetch = vi.fn(async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    const offlineManager = new DictManager(extDir, storageDir, offlineFetch)
    const cachedWords = await offlineManager.loadDict(dict, ['https://primary.test/dicts'])
    expect(cachedWords).toHaveLength(1)
    expect(cachedWords[0].name).toBe('abandon')
    expect(offlineFetch).not.toHaveBeenCalled()
  })

  it('loads bundled fallback dictionary offline without calling network', async () => {
    const extDir = makeTempDir()
    const storageDir = makeTempDir()
    fs.mkdirSync(path.join(extDir, 'assets', 'dicts'), { recursive: true })
    fs.writeFileSync(
      path.join(extDir, 'assets', 'dicts', 'CET4_T.json'),
      JSON.stringify([{ name: 'cancel', trans: ['vt. 取消'] }]),
    )

    const mockFetch = vi.fn() as unknown as typeof fetch
    const manager = new DictManager(extDir, storageDir, mockFetch)
    const dict: DictionaryResource = {
      id: 'cet4',
      name: 'CET-4',
      description: 'CET-4',
      category: '中国考试',
      tags: [],
      url: 'CET4_T.json',
      length: 1,
      language: 'en',
      languageCategory: 'en',
    }

    const words = await manager.loadDict(dict)
    expect(words[0].name).toBe('cancel')
    expect(mockFetch).not.toHaveBeenCalled()

    // After refreshing/downloading a newer copy to disk cache, loadLocalSync prefers downloaded cache over bundled copy
    const refreshFetch = vi.fn(async () =>
      new Response(JSON.stringify([{ name: 'cancel', trans: ['vt. 已刷新释义'] }]), { status: 200 }),
    ) as unknown as typeof fetch
    const refresher = new DictManager(extDir, storageDir, refreshFetch)
    await refresher.loadDict(dict, ['https://mirror.test/dicts'], { forceRefresh: true })

    const restarted = new DictManager(extDir, storageDir, mockFetch)
    const synced = restarted.loadLocalSync(dict)
    expect(synced?.[0].trans).toEqual(['vt. 已刷新释义'])
  })

  it('scans custom local dictionary files and folders via DictCatalog (Issues #49, #87)', async () => {
    const extDir = makeTempDir()
    const customDir = makeTempDir()
    fs.mkdirSync(path.join(extDir, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(extDir, 'assets', 'dictionaries.json'), JSON.stringify([]))

    const customFile = path.join(customDir, 'my-course.json')
    fs.writeFileSync(customFile, JSON.stringify([{ name: 'ephemeral', trans: ['adj. 短暂的'] }]))

    const catalog = new DictCatalog(extDir)
    const all = catalog.getAll([customDir])
    expect(all).toHaveLength(1)
    expect(all[0].name).toBe('my-course')
    expect(all[0].isCustom).toBe(true)

    const manager = new DictManager(extDir, makeTempDir())
    const words = await manager.loadDict(all[0])
    expect(words).toEqual([{ name: 'ephemeral', trans: ['adj. 短暂的'] }])
  })
})
