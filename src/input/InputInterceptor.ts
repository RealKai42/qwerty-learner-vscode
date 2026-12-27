import * as vscode from 'vscode'
import { InputMode } from '../typings'
import { shouldIgnoreDocumentScheme } from './schemeFilter'

export { shouldIgnoreDocumentScheme }

export interface InputInterceptorHooks {
  onChar: (ch: string) => void
  isReadOnly: () => boolean
  onFallbackToDocumentEdit?: (reason: string) => void
}

interface PendingDeletion {
  uri: vscode.Uri
  line: number
  character: number
  text: string
}

/**
 * Manages typing interception while Qwerty Learner is active.
 * - Preferred mode (`typeCommand`): dynamically registers VS Code's `type` command ONLY when active
 *   and disposes it immediately when paused. Leaves documents 100% untouched (no dirty state, no undo pollution).
 * - Automatic fallback (`documentEdit`): if another extension (e.g. VSCodeVim) already owns `type`,
 *   seamlessly falls back to active-editor-only `onDidChangeTextDocument` interception with exact-text
 *   verified deletion (never corrupts user source code during fast typing or background edits).
 */
export class InputInterceptor implements vscode.Disposable {
  private typeCommandDisposable: vscode.Disposable | null = null
  private docChangeDisposable: vscode.Disposable | null = null
  private activeStrategy: 'none' | 'typeCommand' | 'documentEdit' = 'none'
  private deleteQueue: Promise<void> = Promise.resolve()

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
          // Ignore newline/tab so Enter/Tab don't count as accidental typos
          if (ch === '\n' || ch === '\r' || ch === '\t') continue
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
      if (this.hooks.isReadOnly()) return
      if (e.contentChanges.length === 0) return

      // Ignore Undo / Redo operations so history navigation is never treated as typing
      if (
        e.reason === vscode.TextDocumentChangeReason.Undo ||
        e.reason === vscode.TextDocumentChangeReason.Redo
      ) {
        return
      }

      // Only intercept the currently focused editor (ignore background/formatter/other-tab edits)
      const activeDoc = vscode.window.activeTextEditor?.document
      if (!activeDoc || activeDoc.uri.toString() !== e.document.uri.toString()) return

      const { uri } = e.document
      if (shouldIgnoreDocumentScheme(uri.scheme)) return

      // Only intercept pure insertions (rangeLength === 0, text.length > 0).
      // Our own WorkspaceEdit deletions produce text === '' so they are naturally ignored without muting real keystrokes.
      const insertions = e.contentChanges.filter((change) => change.rangeLength === 0 && change.text.length > 0)
      if (insertions.length === 0) return

      const pendingItems: PendingDeletion[] = insertions.map((change) => ({
        uri,
        line: change.range.start.line,
        character: change.range.start.character,
        text: change.text,
      }))

      // Queue exact-text verified deletion so stale ranges under fast typing can NEVER delete user source code
      this.deleteQueue = this.deleteQueue
        .then(async () => {
          const doc = vscode.window.activeTextEditor?.document
          if (!doc || doc.uri.toString() !== uri.toString()) return

          const verifiedRanges: vscode.Range[] = []
          for (const item of pendingItems) {
            const range = this.findVerifiedDeletionRange(doc, item)
            if (range) verifiedRanges.push(range)
          }
          if (verifiedRanges.length === 0) return

          const edit = new vscode.WorkspaceEdit()
          const sorted = verifiedRanges.sort((a, b) => b.start.compareTo(a.start))
          for (const range of sorted) {
            edit.delete(uri, range)
          }
          await vscode.workspace.applyEdit(edit)
        })
        .catch(() => undefined)

      for (const change of insertions) {
        for (const ch of change.text) {
          if (ch === '\n' || ch === '\r' || ch === '\t') continue
          this.hooks.onChar(ch)
        }
      }
    })
  }

  /**
   * Locate the exact inserted text at or immediately left of the recorded offset (in case an earlier
   * queued deletion shifted the line left). Returns null if the text does not match verbatim so
   * existing user code is never accidentally deleted.
   */
  private findVerifiedDeletionRange(doc: vscode.TextDocument, item: PendingDeletion): vscode.Range | null {
    if (item.line < 0 || item.line >= doc.lineCount) return null
    const lines = item.text.split(/\r?\n/)

    const buildRange = (startChar: number): vscode.Range => {
      const start = new vscode.Position(item.line, startChar)
      const end =
        lines.length === 1
          ? new vscode.Position(item.line, startChar + lines[0].length)
          : new vscode.Position(item.line + lines.length - 1, lines[lines.length - 1].length)
      return new vscode.Range(start, end)
    }

    // 1. Check exact recorded position first
    const exact = buildRange(item.character)
    if (doc.getText(exact) === item.text) return exact

    // 2. For single-line typing under rapid keystrokes, earlier deletions shift column left
    if (lines.length === 1) {
      const lineText = doc.lineAt(item.line).text
      const maxStart = Math.min(item.character, lineText.length - item.text.length)
      const minStart = Math.max(0, item.character - 16)
      for (let col = maxStart; col >= minStart; col--) {
        if (lineText.slice(col, col + item.text.length) === item.text) {
          return buildRange(col)
        }
      }
    }

    return null
  }
}
