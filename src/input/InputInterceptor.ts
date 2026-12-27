import * as vscode from 'vscode'
import { InputMode } from '../typings'
import { shouldIgnoreDocumentScheme } from './schemeFilter'

export { shouldIgnoreDocumentScheme }

export interface InputInterceptorHooks {
  onChar: (ch: string) => void
  isReadOnly: () => boolean
  onFallbackToDocumentEdit?: (reason: string) => void
}

interface PendingInsertion {
  id: number
  uriStr: string
  startOffset: number
  length: number
  text: string
}

const PURE_NEWLINE_INDENT_RE = /^[\r\n]+[ \t]*$/

/**
 * Manages typing interception while Qwerty Learner is active.
 * - Preferred mode (`typeCommand`): dynamically registers VS Code's `type` command ONLY when active
 *   and disposes it immediately when paused. Leaves documents 100% untouched.
 * - Automatic fallback (`documentEdit`): tracks exact 1D document character offsets of inserted
 *   text and deterministically rebases/invalidates them on every intervening edit (Backspace,
 *   multi-cursor, Vim chords, Undo, or our own queued deletions). Never performs fuzzy scanning
 *   into pre-existing source code.
 */
export class InputInterceptor implements vscode.Disposable {
  private typeCommandDisposable: vscode.Disposable | null = null
  private docChangeDisposable: vscode.Disposable | null = null
  private activeStrategy: 'none' | 'typeCommand' | 'documentEdit' = 'none'
  private deleteQueue: Promise<void> = Promise.resolve()
  private pendingInsertions: PendingInsertion[] = []
  private nextInsertionId = 1
  private sessionGen = 0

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
        if (PURE_NEWLINE_INDENT_RE.test(text)) return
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
    this.sessionGen += 1
    this.pendingInsertions = []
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
    const gen = this.sessionGen

    this.docChangeDisposable = vscode.workspace.onDidChangeTextDocument((e) => {
      if (gen !== this.sessionGen || e.contentChanges.length === 0) return

      const uriStr = e.document.uri.toString()
      const activeDoc = vscode.window.activeTextEditor?.document
      const canIntercept =
        !this.hooks.isReadOnly() &&
        e.reason !== vscode.TextDocumentChangeReason.Undo &&
        e.reason !== vscode.TextDocumentChangeReason.Redo &&
        Boolean(activeDoc && activeDoc.uri.toString() === uriStr) &&
        !shouldIgnoreDocumentScheme(e.document.uri.scheme)

      // Process contentChanges in one sequential loop so EVERY change (pure insert, replacement,
      // deletion, Backspace, Undo, or mixed multi-cursor) deterministically rebases/invalidates
      // both prior pending insertions and earlier insertions from this same event.
      const newInsertions: PendingInsertion[] = []
      for (const change of e.contentChanges) {
        this.rebasePendingInsertions(uriStr, [change])
        if (canIntercept && change.rangeLength === 0 && change.text.length > 0) {
          const item: PendingInsertion = {
            id: this.nextInsertionId++,
            uriStr,
            startOffset: change.rangeOffset,
            length: change.text.length,
            text: change.text,
          }
          this.pendingInsertions.push(item)
          newInsertions.push(item)
        }
      }

      if (newInsertions.length === 0) return

      const targetIds = new Set(newInsertions.map((item) => item.id))
      const uri = e.document.uri

      this.deleteQueue = this.deleteQueue
        .then(async () => {
          if (gen !== this.sessionGen) return
          const stillValid = this.pendingInsertions.filter((item) => targetIds.has(item.id))
          // Always remove tracked IDs before any early return so switching tabs never leaks pendingInsertions
          this.pendingInsertions = this.pendingInsertions.filter((item) => !targetIds.has(item.id))
          if (stillValid.length === 0) return

          const doc = vscode.window.activeTextEditor?.document
          if (!doc || doc.uri.toString() !== uriStr) return

          const verifiedRanges: vscode.Range[] = []
          for (const item of stillValid) {
            const start = doc.positionAt(item.startOffset)
            const end = doc.positionAt(item.startOffset + item.length)
            const range = new vscode.Range(start, end)
            // Strict exact-offset match ONLY — never scan neighboring user source code
            if (doc.getText(range) === item.text) {
              verifiedRanges.push(range)
            }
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

      for (const item of newInsertions) {
        if (PURE_NEWLINE_INDENT_RE.test(item.text)) continue
        for (const ch of item.text) {
          if (ch === '\n' || ch === '\r' || ch === '\t') continue
          this.hooks.onChar(ch)
        }
      }
    })
  }

  private rebasePendingInsertions(
    uriStr: string,
    changes: readonly vscode.TextDocumentContentChangeEvent[],
  ): void {
    if (this.pendingInsertions.length === 0) return

    let remaining = this.pendingInsertions
    for (const change of changes) {
      const cStart = change.rangeOffset
      const cEnd = change.rangeOffset + change.rangeLength
      const delta = change.text.length - change.rangeLength

      const next: PendingInsertion[] = []
      for (const item of remaining) {
        if (item.uriStr !== uriStr) {
          next.push(item)
          continue
        }
        const pStart = item.startOffset
        const pEnd = item.startOffset + item.length

        if (cEnd <= pStart) {
          // Change strictly precedes this insertion -> deterministically shift offset
          item.startOffset += delta
          next.push(item)
        } else if (cStart >= pEnd) {
          // Change strictly follows this insertion -> offset unchanged
          next.push(item)
        }
        // Otherwise change overlaps or replaces this insertion (e.g. Backspace/Undo/Vim/our delete) -> invalidate!
      }
      remaining = next
    }
    this.pendingInsertions = remaining
  }
}
