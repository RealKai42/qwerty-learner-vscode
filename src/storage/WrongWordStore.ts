import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { LanguageType, Word, WrongWordRecord } from '../typings'

/**
 * Structured wrong-words storage persisted under `globalStorageUri/wrong-words.json`.
 * Never writes inside the extension installation directory (survives updates & read-only installs).
 */
export class WrongWordStore {
  private readonly filePath: string
  private records = new Map<string, WrongWordRecord>()

  constructor(storageDir: string) {
    this.filePath = path.join(storageDir, 'wrong-words.json')
    this.loadSync()
  }

  public get storagePath(): string {
    return this.filePath
  }

  public record(word: Word, dictId: string, dictName: string, language?: LanguageType): WrongWordRecord {
    const key = this.makeKey(word.name)
    const existing = this.records.get(key)
    const effectiveLang = word.language ?? language ?? existing?.language
    const updated: WrongWordRecord = existing
      ? {
          ...existing,
          trans: word.trans.length > 0 ? word.trans : existing.trans,
          usphone: word.usphone ?? existing.usphone,
          ukphone: word.ukphone ?? existing.ukphone,
          notation: word.notation ?? existing.notation,
          language: effectiveLang,
          dictId,
          dictName,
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

  public getWrongCount(wordName: string): number {
    return this.records.get(this.makeKey(wordName))?.wrongCount ?? 0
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

  public remove(wordName: string): boolean {
    const deleted = this.records.delete(this.makeKey(wordName))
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
      const trans = rec.trans.join('; ').replace(/\|/g, '\\|')
      const safeName = rec.name.replace(/\|/g, '\\|')
      const safeMeta = phoneOrNotation.replace(/\|/g, '\\|')
      const safeDict = rec.dictName.replace(/\|/g, '\\|')
      lines.push(`| ${idx + 1} | **${safeName}** | ${safeMeta} | ${trans} | ${rec.wrongCount} | ${safeDict} |`)
    })

    lines.push('')
    return lines.join('\n')
  }

  public async save(): Promise<void> {
    try {
      await fsp.mkdir(path.dirname(this.filePath), { recursive: true })
      const payload = JSON.stringify(this.list(), null, 2)
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
      await fsp.writeFile(tmpPath, payload, 'utf8')
      await fsp.rename(tmpPath, this.filePath)
    } catch {
      // Ignore storage write errors gracefully
    }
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
          this.records.set(this.makeKey(rec.name), rec)
        }
      }
    } catch {
      // Start fresh on corrupt file
    }
  }

  private makeKey(wordName: string): string {
    return wordName.trim().toLowerCase()
  }
}
