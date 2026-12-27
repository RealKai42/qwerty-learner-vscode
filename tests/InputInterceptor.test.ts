import { beforeEach, describe, expect, it, vi } from 'vitest'

type CommandHandler = (...args: unknown[]) => unknown

const registeredCommands = new Map<string, CommandHandler>()
let forceTypeConflict = false
const executedCommands: { command: string; args: unknown[] }[] = []
let docChangeListener: ((e: unknown) => void) | null = null
const deletedRanges: { line: number; startChar: number; endChar: number }[] = []

let mockActiveDocText = 'const x = 1;'
let mockActiveDocUri = 'vscode-notebook-cell://cell1'

function createMockDoc(uriStr: string, scheme: string, text: string) {
  return {
    uri: { scheme, toString: () => uriStr },
    lineCount: 1,
    lineAt: () => ({ text }),
    getText: (range: { start: { character: number }; end: { character: number } }) =>
      text.slice(range.start.character, range.end.character),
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
    applyEdit: vi.fn(async (edit: { ops: { start: { line: number; character: number }; end: { character: number } }[] }) => {
      for (const r of edit.ops) {
        deletedRanges.push({ line: r.start.line, startChar: r.start.character, endChar: r.end.character })
        mockActiveDocText = mockActiveDocText.slice(0, r.start.character) + mockActiveDocText.slice(r.end.character)
      }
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
    public ops: { start: { line: number; character: number }; end: { character: number } }[] = []
    delete(_uri: unknown, range: { start: { line: number; character: number }; end: { character: number } }) {
      this.ops.push(range)
    }
  },
}))

import { InputInterceptor } from '../src/input/InputInterceptor'

describe('InputInterceptor', () => {
  beforeEach(() => {
    registeredCommands.clear()
    executedCommands.length = 0
    deletedRanges.length = 0
    forceTypeConflict = false
    docChangeListener = null
    mockActiveDocText = 'const x = 1;'
    mockActiveDocUri = 'vscode-notebook-cell://cell1'
  })

  it('registers type command only while started, skips newline/tab, and disposes on stop', async () => {
    const chars: string[] = []
    let readOnly = false
    const interceptor = new InputInterceptor({
      onChar: (ch) => chars.push(ch),
      isReadOnly: () => readOnly,
    })

    expect(registeredCommands.has('type')).toBe(false)
    interceptor.start('auto')
    expect(interceptor.strategy).toBe('typeCommand')
    expect(registeredCommands.has('type')).toBe(true)

    const typeHandler = registeredCommands.get('type')!
    await typeHandler({ text: 'a' })
    await typeHandler({ text: '\n' })
    await typeHandler({ text: '\t' })
    await typeHandler({ text: 'bc' })
    expect(chars).toEqual(['a', 'b', 'c'])
    expect(executedCommands).toHaveLength(0)

    // In read-only mode, passes typing through to default:type
    readOnly = true
    await typeHandler({ text: 'x' })
    expect(chars).toEqual(['a', 'b', 'c'])
    expect(executedCommands).toEqual([{ command: 'default:type', args: [{ text: 'x' }] }])

    interceptor.stop()
    expect(interceptor.strategy).toBe('none')
    expect(registeredCommands.has('type')).toBe(false)
  })

  it('falls back safely on conflict, ignores background/Undo/replacement edits, and verifies text before deleting', async () => {
    forceTypeConflict = true
    const chars: string[] = []
    const fallbackSpy = vi.fn()

    const interceptor = new InputInterceptor({
      onChar: (ch) => chars.push(ch),
      isReadOnly: () => false,
      onFallbackToDocumentEdit: fallbackSpy,
    })

    interceptor.start('auto')
    expect(interceptor.strategy).toBe('documentEdit')
    expect(fallbackSpy).toHaveBeenCalledTimes(1)
    expect(docChangeListener).not.toBeNull()

    // 1. Background/other-tab edit must be ignored completely
    docChangeListener!({
      document: { uri: { scheme: 'file', toString: () => 'file:///other.ts' } },
      contentChanges: [{ range: { start: { line: 0, character: 0 } }, rangeLength: 0, text: 'z' }],
    })
    expect(chars).toEqual([])

    // 2. Undo/Redo edit must be ignored
    docChangeListener!({
      reason: 1,
      document: { uri: { scheme: 'vscode-notebook-cell', toString: () => mockActiveDocUri } },
      contentChanges: [{ range: { start: { line: 0, character: 0 } }, rangeLength: 0, text: 'u' }],
    })
    expect(chars).toEqual([])

    // 3. Replacement over selection (rangeLength > 0) must be ignored
    docChangeListener!({
      document: { uri: { scheme: 'vscode-notebook-cell', toString: () => mockActiveDocUri } },
      contentChanges: [{ range: { start: { line: 0, character: 0 } }, rangeLength: 5, text: 'r' }],
    })
    expect(chars).toEqual([])

    // 4. Genuine fast typing inside .ipynb cell ("h" then "i" at end of line) deletes ONLY typed chars, never source code
    mockActiveDocText = 'const x = 1;hi'
    docChangeListener!({
      document: { uri: { scheme: 'vscode-notebook-cell', toString: () => mockActiveDocUri } },
      contentChanges: [{ range: { start: { line: 0, character: 12 } }, rangeLength: 0, text: 'h' }],
    })
    docChangeListener!({
      document: { uri: { scheme: 'vscode-notebook-cell', toString: () => mockActiveDocUri } },
      contentChanges: [{ range: { start: { line: 0, character: 13 } }, rangeLength: 0, text: 'i' }],
    })

    await new Promise((r) => setTimeout(r, 15))
    expect(chars).toEqual(['h', 'i'])
    expect(mockActiveDocText).toBe('const x = 1;')

    interceptor.stop()
    expect(docChangeListener).toBeNull()
  })
})
