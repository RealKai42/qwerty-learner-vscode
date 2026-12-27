import * as vscode from 'vscode'
import { InputMode } from '../typings'
import { shouldIgnoreDocumentScheme } from './schemeFilter'

export { shouldIgnoreDocumentScheme }

export interface InputInterceptorHooks {
  onChar: (ch: string) => void
  isReadOnly: () => boolean
  onFallbackToDocumentEdit?: (reason: string) => void
}

/**
 * Manages typing interception while Qwerty Learner is active.
 * - Preferred mode (`typeCommand`): dynamically registers VS Code's `type` command ONLY when active
 *   and disposes it immediately when paused. Leaves documents 100% untouched (no dirty state, no undo pollution).
 * - Automatic fallback (`documentEdit`): if another extension (e.g. VSCodeVim) already owns `type`,
 *   seamlessly falls back to serialized `onDidChangeTextDocument` deletion with `.ipynb` support.
 */
export class InputInterceptor implements vscode.Disposable {
  private typeCommandDisposable: vscode.Disposable | null = null
  private docChangeDisposable: vscode.Disposable | null = null
  private activeStrategy: 'none' | 'typeCommand' | 'documentEdit' = 'none'
  private deleteQueue: Promise<void> = Promise.resolve()
  private selfEditDepth = 0

  constructor(private readonly hooks: InputInterceptorHooks) {}

  public get strategy(): 'none' | 'typeCommand' | 'documentEdit' {
    return this.activeStrategy
  }

  public start(mode: InputMode): void {
    this.stop()

    if (mode === 'documentEdit') {
      this.activateDocumentEditMode()
      return
    }

    try {
      this.typeCommandDisposable = vscode.commands.registerCommand('type', async (args: { text?: string }) => {
        if (this.hooks.isReadOnly()) {
          await vscode.commands.executeCommand('default:type', args)
          return
        }
        const text = args?.text ?? ''
        for (const ch of text) {
          // Ignore newline/tab so Enter/Tab don't count as accidental typos if pressed
          if (ch === '\n' || ch === '\r') continue
          this.hooks.onChar(ch)
        }
      })
      this.activeStrategy = 'typeCommand'
    } catch (err) {
      this.typeCommandDisposable = null
      if (mode === 'auto') {
        this.activateDocumentEditMode()
        const msg = err instanceof Error ? err.message : String(err)
        this.hooks.onFallbackToDocumentEdit?.(msg)
      } else {
        throw err
      }
    }
  }

  public stop(): void {
    if (this.typeCommandDisposable) {
      this.typeCommandDisposable.dispose()
      this.typeCommandDisposable = null
    }
    if (this.docChangeDisposable) {
      this.docChangeDisposable.dispose()
      this.docChangeDisposable = null
    }
    this.activeStrategy = 'none'
  }

  public dispose(): void {
    this.stop()
  }

  private activateDocumentEditMode(): void {
    this.activeStrategy = 'documentEdit'
    this.docChangeDisposable = vscode.workspace.onDidChangeTextDocument((e) => {
      if (this.hooks.isReadOnly() || this.selfEditDepth > 0) return
      if (e.contentChanges.length === 0) return

      const { uri } = e.document
      if (shouldIgnoreDocumentScheme(uri.scheme)) return

      // Filter purely inserted text changes (ignore pure deletions)
      const insertions = e.contentChanges.filter((change) => change.text.length > 0)
      if (insertions.length === 0) return

      // Serialize workspace deletions to avoid race conditions during fast typing (#58)
      const rangesToDelete = insertions.map((change) => {
        const lines = change.text.split(/\r?\n/)
        const start = change.range.start
        const end =
          lines.length === 1
            ? new vscode.Position(start.line, start.character + lines[0].length)
            : new vscode.Position(start.line + lines.length - 1, lines[lines.length - 1].length)
        return new vscode.Range(start, end)
      })

      this.deleteQueue = this.deleteQueue
        .then(async () => {
          const edit = new vscode.WorkspaceEdit()
          // Delete in reverse document order so earlier ranges stay valid
          const sorted = rangesToDelete.sort((a, b) => b.start.compareTo(a.start))
          for (const range of sorted) {
            edit.delete(uri, range)
          }
          this.selfEditDepth += 1
          try {
            await vscode.workspace.applyEdit(edit)
          } finally {
            this.selfEditDepth -= 1
          }
        })
        .catch(() => undefined)

      for (const change of insertions) {
        for (const ch of change.text) {
          if (ch === '\n' || ch === '\r') continue
          this.hooks.onChar(ch)
        }
      }
    })
  }
}
