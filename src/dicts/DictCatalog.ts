import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { DictionaryResource } from '../typings'

export const DEFAULT_DICT_ID = 'cet4'

export function expandHomePath(rawPath: string): string {
  if (rawPath === '~') {
    return os.homedir()
  }
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return path.join(os.homedir(), rawPath.slice(2))
  }
  return rawPath
}

export class DictCatalog {
  private readonly catalogPath: string
  private builtinDicts: DictionaryResource[] = []

  constructor(extensionPath: string) {
    this.catalogPath = path.join(extensionPath, 'assets', 'dictionaries.json')
    this.loadBuiltinCatalog()
  }

  private loadBuiltinCatalog(): void {
    try {
      const content = fs.readFileSync(this.catalogPath, 'utf8')
      const parsed = JSON.parse(content)
      if (Array.isArray(parsed)) {
        this.builtinDicts = parsed
      }
    } catch {
      this.builtinDicts = [
        {
          id: DEFAULT_DICT_ID,
          name: 'CET-4',
          description: '大学英语四级词库',
          category: '中国考试',
          tags: ['大学英语'],
          url: 'CET4_T.json',
          length: 2607,
          language: 'en',
          languageCategory: 'en',
        },
      ]
    }
  }

  public getAll(customPaths: string[] = []): DictionaryResource[] {
    const customDicts = this.scanCustomDicts(customPaths)
    return [...customDicts, ...this.builtinDicts]
  }

  public findById(id: string, customPaths: string[] = []): DictionaryResource | undefined {
    const builtin = this.builtinDicts.find((d) => d.id === id)
    if (builtin) return builtin
    if (customPaths.length === 0) return undefined
    return this.scanCustomDicts(customPaths).find((d) => d.id === id)
  }

  public getDefault(): DictionaryResource {
    return this.builtinDicts.find((d) => d.id === DEFAULT_DICT_ID) ?? this.builtinDicts[0]
  }

  private scanCustomDicts(customPaths: string[]): DictionaryResource[] {
    const results: DictionaryResource[] = []
    const seenPaths = new Set<string>()

    const addFile = (filePath: string) => {
      const resolved = path.resolve(filePath)
      if (seenPaths.has(resolved) || !resolved.toLowerCase().endsWith('.json')) return
      seenPaths.add(resolved)

      try {
        const raw = fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '')
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return

        const baseName = path.basename(resolved, path.extname(resolved))
        const hash = crypto.createHash('sha1').update(resolved).digest('hex').slice(0, 8)
        results.push({
          id: `custom:${hash}:${baseName}`,
          name: baseName,
          description: `本地词库 (${resolved})`,
          category: '本地自定义',
          tags: ['自定义词库'],
          url: resolved,
          length: parsed.length,
          language: 'en',
          languageCategory: 'en',
          isCustom: true,
        })
      } catch {
        // Ignore unreadable or malformed JSON files
      }
    }

    for (const rawPath of customPaths) {
      if (typeof rawPath !== 'string' || !rawPath.trim()) continue
      const expanded = expandHomePath(rawPath.trim())
      try {
        const stat = fs.statSync(expanded)
        if (stat.isFile()) {
          addFile(expanded)
        } else if (stat.isDirectory()) {
          const entries = fs.readdirSync(expanded).sort()
          for (const name of entries) {
            const full = path.join(expanded, name)
            try {
              if (fs.statSync(full).isFile() && name.toLowerCase().endsWith('.json')) {
                addFile(full)
              }
            } catch {
              // Ignore inaccessible entry
            }
          }
        }
      } catch {
        // Ignore missing user-configured path
      }
    }

    return results
  }
}
