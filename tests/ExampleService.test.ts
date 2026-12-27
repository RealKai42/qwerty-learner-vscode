import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { escapeMarkdown } from '../src/core/wordUtils'
import { ExampleService, highlightWordInSentence } from '../src/dicts/ExampleService'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qwerty-example-test-'))
  tempDirs.push(dir)
  return dir
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('ExampleService', () => {
  it('highlights word and inflected form while safely escaping surrounding Markdown', () => {
    expect(highlightWordInSentence('She cancelled the meeting.', 'cancel', 'cancelled')).toBe(
      'She **cancelled** the meeting.',
    )
    expect(highlightWordInSentence('An explosive device was found.', 'explosive')).toBe(
      'An **explosive** device was found.',
    )
    const safe = highlightWordInSentence('We co-operate [here](https://evil.test).', 'co-operate', undefined, escapeMarkdown)
    expect(safe).toContain('**co\\-operate**')
    expect(safe).toContain('\\[here\\]\\(https://evil\\.test\\)')
  })

  it('prevents Object.prototype collisions and rejects empty/malformed entries', async () => {
    const storageDir = makeTempDir()
    const fetchSpy = vi.fn(async (url: string | URL | Request) => {
      const target = String(url)
      if (target.endsWith('/en.json')) {
        return new Response(
          JSON.stringify({
            cancel: { en: 'We had to cancel.', zh: '取消。' },
            empty: { en: '', zh: '' },
            corrupt: { en: 123, zh: null },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({
          cancel: { c: [['cancel out', '抵消'], ['', '空搭配']], m: '记住取消。' },
          badnote: { c: 'not-an-array', m: 42 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })

    const service = new ExampleService(storageDir, fetchSpy as unknown as typeof fetch)
    let readyCount = 0
    await new Promise<void>((resolve) => {
      service.ensureLoaded('en', ['https://mirror.test/examples'], () => {
        readyCount += 1
        if (readyCount >= 2) resolve()
      })
    })

    expect(service.lookup({ name: 'toString', trans: ['转字符串'] }, 'code')).toEqual({})
    expect(service.lookup({ name: 'valueOf', trans: ['取值'] }, 'code')).toEqual({})
    expect(service.lookup({ name: 'constructor', trans: ['构造函数'] }, 'en')).toEqual({})
    expect(service.lookup({ name: 'empty', trans: ['空'] }, 'en')).toEqual({})
    expect(service.lookup({ name: 'corrupt', trans: ['测试'] }, 'en')).toEqual({})
    expect(service.lookup({ name: 'badnote', trans: ['测试'] }, 'en')).toEqual({})
    expect(service.lookup({ name: 'cancel', trans: ['取消'] }, 'en').note?.c).toEqual([['cancel out', '抵消']])
  })

  it('deduplicates callbacks and recovers cleanly after clearCache() or source changes while in-flight', async () => {
    const storageDir = makeTempDir()
    const staleGate = deferred<Response>()
    let phase: 'stale' | 'healthy' = 'stale'

    const fetchSpy = vi.fn(async (url: string | URL | Request) => {
      const target = String(url)
      if (phase === 'stale') {
        return staleGate.promise
      }
      if (target.endsWith('/en.json')) {
        return new Response(
          JSON.stringify({ cancel: { en: 'We had to cancel the trip.', zh: '我们不得不取消旅行。' } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({ cancel: { c: [['cancel out', '抵消']], m: 'cancel 常见义为“取消”。' } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })

    const service = new ExampleService(storageDir, fetchSpy as unknown as typeof fetch)
    // Start in-flight request, then clearCache() while it is still pending
    service.ensureLoaded('en', ['https://slow.test/examples'])
    await service.clearCache()

    // Switch to healthy responses and invoke ensureLoaded 3x with the same listener
    phase = 'healthy'
    let notifyCalls = 0
    await new Promise<void>((resolve) => {
      const onReady = () => {
        notifyCalls += 1
        if (notifyCalls === 2) resolve()
      }
      service.ensureLoaded('en', ['https://healthy.test/examples'], onReady)
      service.ensureLoaded('en', ['https://healthy.test/examples'], onReady)
      service.ensureLoaded('en', ['https://healthy.test/examples'], onReady)
    })

    // Resolve stale in-flight request late — must NOT overwrite or corrupt healthy state
    staleGate.resolve(new Response('503', { status: 503 }))
    await Promise.resolve()

    expect(notifyCalls).toBe(2)
    expect(service.lookup({ name: 'cancel', trans: [] }, 'en').example?.zh).toBe('我们不得不取消旅行。')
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
