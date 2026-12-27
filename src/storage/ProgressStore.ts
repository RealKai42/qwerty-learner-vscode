import { DictProgress } from '../typings'

const PROGRESS_MAP_KEY = 'dictProgressMap'
const LEGACY_DICT_KEY = 'dictKey'
const LEGACY_CHAPTER_KEY = 'chapter'
const LEGACY_ORDER_KEY = 'order'

export interface MementoLike {
  get<T>(key: string): T | undefined
  get<T>(key: string, defaultValue: T): T
  update(key: string, value: unknown): Thenable<void> | Promise<void> | void
}

/**
 * Persists per-dictionary learning progress (chapter + word order),
 * migrating seamlessly from legacy single-slot globalState keys.
 */
export class ProgressStore {
  private map: Record<string, DictProgress>

  constructor(private readonly state: MementoLike) {
    const saved = state.get<Record<string, DictProgress>>(PROGRESS_MAP_KEY)
    this.map = saved && typeof saved === 'object' ? { ...saved } : {}

    // One-time migration from v0.3.x single-dict state
    const legacyDictId = state.get<string>(LEGACY_DICT_KEY)
    if (legacyDictId && !this.map[legacyDictId]) {
      const legacyChapter = state.get<number>(LEGACY_CHAPTER_KEY, 0)
      const legacyOrder = state.get<number>(LEGACY_ORDER_KEY, 0)
      if (legacyChapter > 0 || legacyOrder > 0) {
        this.map[legacyDictId] = {
          chapter: Math.max(0, legacyChapter),
          order: Math.max(0, legacyOrder),
          updatedAt: Date.now(),
        }
        void this.persist()
      }
    }
  }

  public get(dictId: string): DictProgress {
    return this.map[dictId] ?? { chapter: 0, order: 0, updatedAt: 0 }
  }

  public save(dictId: string, chapter: number, order: number): void {
    this.map[dictId] = {
      chapter: Math.max(0, chapter),
      order: Math.max(0, order),
      updatedAt: Date.now(),
    }
    void this.persist()
  }

  public getAll(): Record<string, DictProgress> {
    return { ...this.map }
  }

  private persist(): Thenable<void> | Promise<void> | void {
    return this.state.update(PROGRESS_MAP_KEY, this.map)
  }
}
