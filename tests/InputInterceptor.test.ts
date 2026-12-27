import { beforeEach, describe, expect, it, vi } from 'vitest'

type CommandHandler = (...args: unknown[]) => unknown

const registeredCommands = new Map<string, CommandHandler>()
let forceTypeConflict = false
const executedCommands: { command: string; args: unknown[] }[] = []
let docChangeListener: ((e: unknown) => void) | null = null

let mockActiveDocText = 'const x = 1;'
let mockActiveDocUri = 'vscode-notebook-cell://cell1'
let pendingApplyGate: (() => void) | null = null
let blockApplyEdit = false

class MockPosition {
  constructor(
    public line: number,
    public character: number,
  ) {}
  compareTo(other: { line: number; character: number }) {
    return this.line !== other.line ? this.line - other.line : this.character - other.character
  }
}

function offsetToPosition(text: string, offset: number): MockPosition {
  const clamped = Math.max(0, Math.min(offset, text.length))
  const before = text.slice(0, clamped)
  const lines = before.split('\n')
  return new MockPosition(lines.length - 1, lines[lines.length - 1].length)
}

function positionToOffset(text: string, pos: { line: number; character: number }): number {
  const lines = text.split('\n')
  let offset = 0
  for (let i = 0; i < pos.line && i < lines.length; i++) {
    offset += lines[i].length + 1
  }
  return Math.min(text.length, offset + pos.character)
}

function createMockDoc(uriStr: string, scheme: string, text: string) {
  return {
    uri: { scheme, toString: () => uriStr },
    lineCount: text.split('\n').length,
    positionAt: (offset: number) => offsetToPosition(text, offset),
    offsetAt: (pos: { line: number; character: number }) => positionToOffset(text, pos),
    getText: (range: { start: { line: number; character: number }; end: { line: number; character: number } }) => {
      const s = positionToOffset(text, range.start)
      const e = positionToOffset(text, range.end)
      return text.slice(s, e)
    },
  }
}

function emitChanges(
  changes: { rangeOffset: number; rangeLength: number; text: string }[],
  options: { uriStr?: string; reason?: number } = {},
) {
  const uriStr = options.uriStr ?? mockActiveDocUri
  const scheme = uriStr.split(':')[0]
  if (uriStr === mockActiveDocUri) {
    for (const c of changes) {
      mockActiveDocText =
        mockActiveDocText.slice(0, c.rangeOffset) +
        c.text +
        mockActiveDocText.slice(c.rangeOffset + c.rangeLength)
    }
  }
  docChangeListener?.({
    reason: options.reason,
    document: createMockDoc(uriStr, scheme, uriStr === mockActiveDocUri ? mockActiveDocText : ''),
    contentChanges: changes,
  })
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve()
  }
}

vi.mock('vscode', () => ({
  TextDocumentChangeReason: {
    Undo: 1,
    Redo: 2,
  },
  window: {
    get activeTextEditor() {
      return {
        document: createMockDoc(mockActiveDocUri, mockActiveDocUri.split(':')[0], mockActiveDocText),
      }
    },
  },
  commands: {
    registerCommand: vi.fn((id: string, cb: CommandHandler) => {
      if (id === 'type' && forceTypeConflict) {
        throw new Error("command 'type' already exists")
      }
      registeredCommands.set(id, cb)
      return {
        dispose: () => {
          registeredCommands.delete(id)
        },
      }
    }),
    executeCommand: vi.fn(async (command: string, ...args: unknown[]) => {
      executedCommands.push({ command, args })
    }),
  },
  workspace: {
    onDidChangeTextDocument: vi.fn((cb: (e: unknown) => void) => {
      docChangeListener = cb
      return {
        dispose: () => {
          docChangeListener = null
        },
      }
    }),
    applyEdit: vi.fn(async (edit: { ops: { start: { line: number; character: number }; end: { line: number; character: number } }[] }) => {
      if (blockApplyEdit) {
        await new Promise<void>((resolve) => {
          pendingApplyGate = resolve
        })
      }
      const changes: { rangeOffset: number; rangeLength: number; text: string }[] = []
      for (const r of edit.ops) {
        const s = positionToOffset(mockActiveDocText, r.start)
        const e = positionToOffset(mockActiveDocText, r.end)
        changes.push({ rangeOffset: s, rangeLength: e - s, text: '' })
      }
      // Apply deletions and emit document change event just like VS Code does
      emitChanges(changes)
      return true
    }),
  },
  Position: class {
    constructor(
      public line: number,
      public character: number,
    ) {}
    compareTo(other: { line: number; character: number }) {
      return this.line !== other.line ? this.line - other.line : this.character - other.character
    }
  },
  Range: class {
    constructor(
      public start: { line: number; character: number },
      public end: { line: number; character: number },
    ) {}
  },
  WorkspaceEdit: class {
    public ops: { start: { line: number; character: number }; end: { line: number; character: number } }[] = []
    delete(_uri: unknown, range: { start: { line: number; character: number }; end: { line: number; character: number } }) {
      this.ops.push(range)
    }
  },
}))

import { InputInterceptor } from '../src/input/InputInterceptor'

describe('InputInterceptor', () => {
  beforeEach(() => {
    registeredCommands.clear()
    executedCommands.length = 0
    forceTypeConflict = false
    docChangeListener = null
    mockActiveDocText = 'const value = 1;'
    mockActiveDocUri = 'vscode-notebook-cell://cell1'
    pendingApplyGate = null
    blockApplyEdit = false
  })

  it('registers type command only while started, skips newline/indent/tab, and throws in strict typeCommand conflict', async () => {
    const chars: string[] = []
    let readOnly = false
    const interceptor = new InputInterceptor({
      onChar: (ch) => chars.push(ch),
      isReadOnly: () => readOnly,
    })

    interceptor.start('auto')
    expect(interceptor.strategy).toBe('typeCommand')
    const typeHandler = registeredCommands.get('type')!
    await typeHandler({ text: 'a' })
    await typeHandler({ text: '\n    ' })
    await typeHandler({ text: '\t' })
    await typeHandler({ text: 'bc' })
    expect(chars).toEqual(['a', 'b', 'c'])

    readOnly = true
    await typeHandler({ text: 'x' })
    expect(executedCommands).toEqual([{ command: 'default:type', args: [{ text: 'x' }] }])

    interceptor.stop()
    expect(interceptor.strategy).toBe('none')
    expect(registeredCommands.has('type')).toBe(false)

    // Strict typeCommand mode must throw on conflict without silently entering documentEdit
    forceTypeConflict = true
    expect(() => interceptor.start('typeCommand')).toThrow("command 'type' already exists")
    expect(interceptor.strategy).toBe('none')
  })

  it('never deletes pre-existing source code when user hits Backspace during queued deletions', async () => {
    forceTypeConflict = true
    const chars: string[] = []
    const interceptor = new InputInterceptor({
      onChar: (ch) => chars.push(ch),
      isReadOnly: () => false,
    })
    interceptor.start('auto')
    expect(interceptor.strategy).toBe('documentEdit')

    // Pause applyEdit so Backspace arrives BEFORE the queued deletion executes
    blockApplyEdit = true
    mockActiveDocText = 'const value = 1;' // 'e' exists at col 10!
    // User types 'e' at col 16, then immediately hits Backspace before applyEdit finishes
    emitChanges([{ rangeOffset: 16, rangeLength: 0, text: 'e' }])
    emitChanges([{ rangeOffset: 16, rangeLength: 1, text: '' }])

    blockApplyEdit = false
    pendingApplyGate?.()
    await flushMicrotasks()

    // Existing 'e' at col 10 MUST remain untouched!
    expect(mockActiveDocText).toBe('const value = 1;')
    expect(chars).toEqual(['e'])
    interceptor.stop()
  })

  it('handles fast typing, multi-cursor same-line inserts, auto-indent, background/Undo ignores, and stop() cancellation', async () => {
    forceTypeConflict = true
    const chars: string[] = []
    const interceptor = new InputInterceptor({
      onChar: (ch) => chars.push(ch),
      isReadOnly: () => false,
    })
    interceptor.start('auto')

    // 1. Background tab, Undo, and selection replacement are ignored
    emitChanges([{ rangeOffset: 0, rangeLength: 0, text: 'z' }], { uriStr: 'file:///other.ts' })
    emitChanges([{ rangeOffset: 0, rangeLength: 0, text: 'u' }], { reason: 1 })
    emitChanges([{ rangeOffset: 0, rangeLength: 5, text: 'r' }])
    expect(chars).toEqual([])

    // 2. Multi-cursor same-line insert of 'a' at col 25 and col 12 (VS Code delivers reverse offset order)
    mockActiveDocText = 'const a = 1; const b = 2;'
    emitChanges([
      { rangeOffset: 25, rangeLength: 0, text: 'a' },
      { rangeOffset: 12, rangeLength: 0, text: 'a' },
    ])
    await flushMicrotasks()
    expect(mockActiveDocText).toBe('const a = 1; const b = 2;')
    expect(chars).toEqual(['a', 'a'])

    // 2b. Mixed multi-cursor (pure insertion at 10 + earlier selection replacement [0,3) -> 'a'):
    // must rebase offset 10 -> 8 and delete ONLY the inserted 'a', never the pre-existing 'a' at offset 10!
    chars.length = 0
    mockActiveDocText = 'foo 123456xax'
    emitChanges([
      { rangeOffset: 10, rangeLength: 0, text: 'a' },
      { rangeOffset: 0, rangeLength: 3, text: 'a' },
    ])
    await flushMicrotasks()
    expect(mockActiveDocText).toBe('a 123456xax')
    expect(chars).toEqual(['a'])

    // 3. Auto-indent after Enter ("\n    ") is deleted cleanly without forwarding spaces as typos
    chars.length = 0
    mockActiveDocText = 'const x = 1;'
    emitChanges([{ rangeOffset: 12, rangeLength: 0, text: '\n    ' }])
    await flushMicrotasks()
    expect(mockActiveDocText).toBe('const x = 1;')
    expect(chars).toEqual([])

    // 4. stop() cancels already-queued deletions
    mockActiveDocText = 'const x = 1;'
    blockApplyEdit = true
    emitChanges([{ rangeOffset: 12, rangeLength: 0, text: 'k' }])
    interceptor.stop()
    blockApplyEdit = false
    pendingApplyGate?.()
    await flushMicrotasks()
    // Queued deletion was cancelled by stop(), so 'k' stays untouched rather than mutating after pause
    expect(mockActiveDocText).toBe('const x = 1;k')
  })
})
