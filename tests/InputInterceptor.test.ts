import { beforeEach, describe, expect, it, vi } from 'vitest'

type CommandHandler = (...args: unknown[]) => unknown

const registeredCommands = new Map<string, CommandHandler>()
let forceTypeConflict = false
const executedCommands: { command: string; args: unknown[] }[] = []
let docChangeListener: ((e: unknown) => void) | null = null

vi.mock('vscode', () => ({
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
    applyEdit: vi.fn(async () => true),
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
      public start: unknown,
      public end: unknown,
    ) {}
  },
  WorkspaceEdit: class {
    delete() {
      // noop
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
  })

  it('registers type command only while started, intercepts chars, and disposes on stop', async () => {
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

  it('automatically falls back to documentEdit mode when type command conflicts (e.g. VSCodeVim)', () => {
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

    // Works inside Jupyter notebook cells (.ipynb, Issue #85)
    docChangeListener!({
      document: { uri: { scheme: 'vscode-notebook-cell' } },
      contentChanges: [{ range: { start: { line: 0, character: 0 } }, text: 'hi' }],
    })
    expect(chars).toEqual(['h', 'i'])

    interceptor.stop()
    expect(docChangeListener).toBeNull()
  })
})
