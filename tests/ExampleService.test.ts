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
    // Split-phrase array form highlighting with escaping
    expect(
      highlightWordInSentence(
        'They accused him of stealing [files].',
        'accuse ... of ...',
        ['accused', 'of'],
        escapeMarkdown,
      ),
    ).toBe('They **accused** him **of** stealing \\[files\\]\\.')
    // Digit-leading phrase respects word boundary
    expect(highlightWordInSentence('Using 3D printing at home.', '3D printing')).toBe('Using **3D printing** at home.')
    expect(highlightWordInSentence('Using my3D printing at home.', '3D printing')).toBe('Using my3D printing at home.')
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
      if (target.endsWith('/phrases.json')) {
        return new Response(
          JSON.stringify({
            'at a loss': {
              en: 'I was at a loss when she suddenly started crying.',
              zh: '她突然哭起来，我一时不知所措。',
              other: [
                {
                  for: ['不知所措；亏本'],
                  en: 'The shop had to sell the old stock at a loss.',
                  zh: '这家商店只好亏本出售旧库存。',
                },
              ],
            },
            'A/B testing': {
              en: 'We used A/B testing to find which headline worked better.',
              zh: '我们用分组对照测试来找出哪个标题效果更好。',
            },
            'accuse ... of ...': {
              en: 'They accused him of stealing the files.',
              zh: '他们指控他偷窃文件。',
              form: ['accused', 'of'],
            },
            'as far as I know': {
              en: 'As far as I know, the office is closed today.',
              zh: '据我所知，办公室今天关门。',
            },
            'in stock': {
              en: 'The shoes are still in stock.',
              zh: '这双鞋还有现货。',
              other: [{ for: ['股票市场'] }],
            },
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
        if (readyCount >= 3) resolve()
      })
    })

    expect(service.lookup({ name: 'toString', trans: ['转字符串'] }, 'code')).toEqual({})
    expect(service.lookup({ name: 'valueOf', trans: ['取值'] }, 'code')).toEqual({})
    expect(service.lookup({ name: 'constructor', trans: ['构造函数'] }, 'en')).toEqual({})
    expect(service.lookup({ name: 'empty', trans: ['空'] }, 'en')).toEqual({})
    expect(service.lookup({ name: 'corrupt', trans: ['测试'] }, 'en')).toEqual({})
    expect(service.lookup({ name: 'badnote', trans: ['测试'] }, 'en')).toEqual({})
    expect(service.lookup({ name: 'cancel', trans: ['取消'] }, 'en').note?.c).toEqual([['cancel out', '抵消']])
    // Phrase lookup: default meaning vs meaning-specific override in `other`
    expect(service.lookup({ name: 'at a loss', trans: ['不知所措'] }, 'en').example?.zh).toBe(
      '她突然哭起来，我一时不知所措。',
    )
    expect(service.lookup({ name: 'at a loss', trans: ['prep. 不知所措, 亏本'] }, 'en').example?.zh).toBe(
      '这家商店只好亏本出售旧库存。',
    )
    expect(service.lookup({ name: 'A/B testing', trans: ['分组对照测试'] }, 'en').example?.en).toContain('A/B testing')
    // Split-phrase array form preserved
    expect(service.lookup({ name: 'accuse ... of ...', trans: ['指控'] }, 'en').example?.form).toEqual([
      'accused',
      'of',
    ])
    // Case-insensitive lookup for mixed-case phrase keys
    expect(service.lookup({ name: 'as far as i know', trans: ['据我所知'] }, 'en').example?.zh).toBe(
      '据我所知，办公室今天关门。',
    )
    // Negative `other` override suppresses mismatched default sentence
    expect(service.lookup({ name: 'in stock', trans: ['有现货'] }, 'en').example?.zh).toBe('这双鞋还有现货。')
    expect(service.lookup({ name: 'in stock', trans: ['n. 股票市场'] }, 'en').example).toBeUndefined()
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
      if (target.endsWith('/phrases.json')) {
        return new Response(
          JSON.stringify({ 'KV cache': { en: 'The KV cache speeds up inference.', zh: '键值缓存可加速推理。' } }),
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
        if (notifyCalls === 3) resolve()
      }
      service.ensureLoaded('en', ['https://healthy.test/examples'], onReady)
      service.ensureLoaded('en', ['https://healthy.test/examples'], onReady)
      service.ensureLoaded('en', ['https://healthy.test/examples'], onReady)
    })

    // Resolve stale in-flight request late — must NOT overwrite or corrupt healthy state
    staleGate.resolve(new Response('503', { status: 503 }))
    await Promise.resolve()

    expect(notifyCalls).toBe(3)
    expect(service.lookup({ name: 'cancel', trans: [] }, 'en').example?.zh).toBe('我们不得不取消旅行。')
    expect(service.lookup({ name: 'KV cache', trans: [] }, 'code').example?.zh).toBe('键值缓存可加速推理。')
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
