import crypto from 'crypto'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { LanguageType, Word, WrongWordRecord } from '../typings'

export interface RecordWrongOptions {
  /** When true (e.g. practicing inside Wrong Words mode), keep the existing original source dictionary. */
  preserveSource?: boolean
}

function escapeTableCell(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').trim()
}

/**
 * Structured wrong-words storage persisted under `globalStorageUri/wrong-words.json`.
 * Never writes inside the extension installation directory (survives updates & read-only installs).
 * Keys entries by `(language, lowercase name, notation)` so cross-language homographs and
 * Japanese homophones never collide.
 */
export class WrongWordStore {
  private readonly filePath: string
  private records = new Map<string, WrongWordRecord>()
  private saveQueue: Promise<void> = Promise.resolve()

  constructor(storageDir: string) {
    this.filePath = path.join(storageDir, 'wrong-words.json')
    this.loadSync()
  }

  public get storagePath(): string {
    return this.filePath
  }

  public record(
    word: Word,
    dictId: string,
    dictName: string,
    language?: LanguageType,
    options: RecordWrongOptions = {},
  ): WrongWordRecord {
    const effectiveLang = word.language ?? language
    const key = this.makeKey(word.name, effectiveLang, word.notation)
    const existing = this.records.get(key)
    const keepSource = Boolean(options.preserveSource && existing)

    const updated: WrongWordRecord = existing
      ? {
          ...existing,
          trans: word.trans.length > 0 ? word.trans : existing.trans,
          usphone: word.usphone ?? existing.usphone,
          ukphone: word.ukphone ?? existing.ukphone,
          notation: word.notation ?? existing.notation,
          language: effectiveLang ?? existing.language,
          dictId: keepSource ? existing.dictId : dictId,
          dictName: keepSource ? existing.dictName : dictName,
          wrongCount: existing.wrongCount + 1,
          lastWrongAt: Date.now(),
        }
      : {
          name: word.name,
          trans: word.trans,
          usphone: word.usphone,
          ukphone: word.ukphone,
          notation: word.notation,
          language: effectiveLang,
          dictId,
          dictName,
          wrongCount: 1,
          lastWrongAt: Date.now(),
        }

    this.records.set(key, updated)
    void this.save()
    return updated
  }

  public getWrongCount(wordOrName: string | Word, language?: LanguageType): number {
    if (typeof wordOrName === 'string') {
      return this.records.get(this.makeKey(wordOrName, language))?.wrongCount ?? 0
    }
    const lang = wordOrName.language ?? language
    return this.records.get(this.makeKey(wordOrName.name, lang, wordOrName.notation))?.wrongCount ?? 0
  }

  public list(): WrongWordRecord[] {
    return Array.from(this.records.values()).sort((a, b) => {
      if (b.wrongCount !== a.wrongCount) return b.wrongCount - a.wrongCount
      return b.lastWrongAt - a.lastWrongAt
    })
  }

  public size(): number {
    return this.records.size
  }

  public toWordList(): Word[] {
    return this.list().map((rec) => ({
      name: rec.name,
      trans: rec.trans,
      ...(rec.usphone ? { usphone: rec.usphone } : {}),
      ...(rec.ukphone ? { ukphone: rec.ukphone } : {}),
      ...(rec.notation ? { notation: rec.notation } : {}),
      ...(rec.language ? { language: rec.language } : {}),
    }))
  }

  public remove(wordName: string, language?: LanguageType, notation?: string): boolean {
    const deleted = this.records.delete(this.makeKey(wordName, language, notation))
    if (deleted) {
      void this.save()
    }
    return deleted
  }

  public async clear(): Promise<void> {
    this.records.clear()
    await this.save()
  }

  public formatAsMarkdown(): string {
    const list = this.list()
    if (list.length === 0) {
      return '# Qwerty Learner 错词本\n\n暂无错词记录。\n'
    }

    const lines: string[] = [
      '# Qwerty Learner 错词本',
      '',
      `共 **${list.length}** 个错词（按错误次数倒序排列）：`,
      '',
      '| # | 单词 | 音标 / 写法 | 释义 | 错误次数 | 来源词典 |',
      '| :-: | :--- | :--- | :--- | :-: | :--- |',
    ]

    list.forEach((rec, idx) => {
      const phoneOrNotation = rec.notation
        ? rec.notation
        : rec.usphone
          ? `/${rec.usphone}/`
          : rec.ukphone
            ? `/${rec.ukphone}/`
            : ''
      const trans = escapeTableCell(rec.trans.join('; '))
      const safeName = escapeTableCell(rec.name).replace(/\*/g, '\\*')
      const safeMeta = escapeTableCell(phoneOrNotation)
      const safeDict = escapeTableCell(rec.dictName)
      lines.push(`| ${idx + 1} | **${safeName}** | ${safeMeta} | ${trans} | ${rec.wrongCount} | ${safeDict} |`)
    })

    lines.push('')
    return lines.join('\n')
  }

  public save(): Promise<void> {
    const snapshot = JSON.stringify(this.list(), null, 2)
    this.saveQueue = this.saveQueue.then(async () => {
      const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
      try {
        await fsp.mkdir(path.dirname(this.filePath), { recursive: true })
        await fsp.writeFile(tmpPath, snapshot, 'utf8')
        await fsp.rename(tmpPath, this.filePath)
      } catch {
        await fsp.unlink(tmpPath).catch(() => undefined)
      }
    })
    return this.saveQueue
  }

  private loadSync(): void {
    try {
      if (!fs.existsSync(this.filePath)) return
      const raw = fs.readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return
      for (const item of parsed) {
        if (item && typeof item.name === 'string' && item.name.trim()) {
          const rec: WrongWordRecord = {
            name: item.name,
            trans: Array.isArray(item.trans) ? item.trans.filter((t: unknown): t is string => typeof t === 'string') : [],
            usphone: typeof item.usphone === 'string' ? item.usphone : undefined,
            ukphone: typeof item.ukphone === 'string' ? item.ukphone : undefined,
            notation: typeof item.notation === 'string' ? item.notation : undefined,
            language: typeof item.language === 'string' ? (item.language as LanguageType) : undefined,
            dictId: typeof item.dictId === 'string' ? item.dictId : '',
            dictName: typeof item.dictName === 'string' ? item.dictName : '',
            wrongCount: typeof item.wrongCount === 'number' && item.wrongCount > 0 ? item.wrongCount : 1,
            lastWrongAt: typeof item.lastWrongAt === 'number' ? item.lastWrongAt : Date.now(),
          }
          this.records.set(this.makeKey(rec.name, rec.language, rec.notation), rec)
        }
      }
    } catch {
      // Start fresh on corrupt file
    }
  }

  private makeKey(wordName: string, language?: LanguageType, notation?: string): string {
    const lang = language ?? 'en'
    const normalizedName = wordName.trim().toLowerCase()
    const normalizedNotation = (notation ?? '').trim()
    return `${lang}\t${normalizedName}\t${normalizedNotation}`
  }
}
