import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExampleService, highlightWordInSentence } from '../src/dicts/ExampleService'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qwerty-example-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('ExampleService', () => {
  it('highlights word and inflected form inside example sentences', () => {
    expect(highlightWordInSentence('She cancelled the meeting.', 'cancel', 'cancelled')).toBe(
      'She **cancelled** the meeting.',
    )
    expect(highlightWordInSentence('An explosive device was found.', 'explosive')).toBe(
      'An **explosive** device was found.',
    )
  })

  it('lazily fetches English examples and AI notes with mirror fallback and caches on disk', async () => {
    const storageDir = makeTempDir()
    const fetchSpy = vi.fn(async (url: string | URL | Request) => {
      const target = String(url)
      if (target.startsWith('https://primary.test')) {
        return new Response('<html>502</html>', { status: 502, headers: { 'content-type': 'text/html' } })
      }
      if (target.endsWith('/en.json')) {
        return new Response(
          JSON.stringify({ cancel: { en: 'We had to cancel the trip.', zh: '我们不得不取消旅行。' } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (target.endsWith('/notes.json')) {
        return new Response(
          JSON.stringify({ cancel: { c: [['cancel out', '抵消']], m: 'cancel 常见义为“取消”。' } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('not found', { status: 404 })
    })

    const service = new ExampleService(storageDir, fetchSpy as unknown as typeof fetch)
    let readyCount = 0
    await new Promise<void>((resolve) => {
      service.ensureLoaded('en', ['https://primary.test/examples', 'https://mirror.test/examples'], () => {
        readyCount += 1
        if (readyCount >= 2) resolve()
      })
    })

    const result = service.lookup({ name: 'cancel', trans: ['vt. 取消'] }, 'en')
    expect(result.example?.en).toBe('We had to cancel the trip.')
    expect(result.note?.c).toEqual([['cancel out', '抵消']])
    expect(result.note?.m).toBe('cancel 常见义为“取消”。')

    // Fresh instance loads offline from disk cache without hitting network
    const offlineFetch = vi.fn(async () => {
      throw new Error('offline')
    })
    const offlineService = new ExampleService(storageDir, offlineFetch as unknown as typeof fetch)
    let offlineReady = 0
    await new Promise<void>((resolve) => {
      offlineService.ensureLoaded('en', ['https://primary.test/examples'], () => {
        offlineReady += 1
        if (offlineReady >= 2) resolve()
      })
    })
    expect(offlineFetch).not.toHaveBeenCalled()
    expect(offlineService.lookup({ name: 'cancel', trans: ['vt. 取消'] }, 'en').example?.zh).toBe(
      '我们不得不取消旅行。',
    )
  })

  it('loads Japanese examples and notes keyed by name + notation', async () => {
    const storageDir = makeTempDir()
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          'koukyou\t好況(こうきょう)': {
            ja: '景気は好況を続けている。',
            zh: '经济持续景气。',
            c: [['好況に沸く', '因景气而沸腾']],
            m: '与不況（ふきょう）相对。',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    const service = new ExampleService(storageDir, fetchSpy as unknown as typeof fetch)
    await new Promise<void>((resolve) => {
      service.ensureLoaded('romaji', ['https://mirror.test/examples'], () => resolve())
    })

    const result = service.lookup({ name: 'koukyou', trans: ['景气'], notation: '好況(こうきょう)' }, 'romaji')
    expect(result.example?.ja).toBe('景気は好況を続けている。')
    expect(result.example?.zh).toBe('经济持续景气。')
    expect(result.note?.m).toBe('与不況（ふきょう）相对。')
  })
})
