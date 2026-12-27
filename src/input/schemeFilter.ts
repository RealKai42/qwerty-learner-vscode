/**
 * URI schemes that should NEVER be intercepted in fallback documentEdit mode.
 * Notably allows `file`, `untitled`, `vscode-remote`, and `vscode-notebook-cell` (.ipynb, Issue #85).
 */
const IGNORED_DOCUMENT_SCHEMES = new Set([
  'output',
  'debug',
  'git',
  'gitlens',
  'vscode-userdata',
  'vscode-settings',
  'vscode-terminal',
  'vscode-scm',
  'walkThroughSnippet',
])

export function shouldIgnoreDocumentScheme(scheme: string): boolean {
  return IGNORED_DOCUMENT_SCHEMES.has(scheme)
}
