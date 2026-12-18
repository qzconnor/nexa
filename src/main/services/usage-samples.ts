import type { UsageWindow } from '@shared/types'
import { forecastCurves, forecastWindow, learnWeights, usageProfile, windowLengthMs, windowStart, type Backtest, type ForecastCurves, type UsageProfile } from '@shared/usage-forecast'
import { addReading, isUsageReading, thinReadings, type UsageReading } from '@shared/usage-history'
import { readJsonGuardedSync, writeJsonAtomic } from '../lib/json-file'

const SAVE_DELAY_MS = 30_000
/** How long a backtest and a profile stay good: both look at days and weeks, a reading changes little. */
const LEARN_TTL_MS = 15 * 60_000

interface SavedV1 {
  version: 1
  samples: Record<string, [number, number][]>
}

interface Saved {
  version: 2
  /** By `<account>\n<window key>`, oldest first. */
  readings: Record<string, UsageReading[]>
}

/** A window's readings for the usage page: the curve so far and where the forecast takes it. */
export interface WindowHistory {
  readings: UsageReading[]
  curves: ForecastCurves | null
  backtest: Backtest | null
  profile: UsageProfile | null
}

/**
 * The readings of every account's limit windows over the last weeks (`usage-history.ts`), for the
 * forecast of each (`usage-forecast.ts`) and the curves on the usage page. Kept in
 * `usage-samples.json`, so the pace is known again right after a restart.
 */
export class UsageSamples {
  private readonly readings = new Map<string, UsageReading[]>()
  /** Readings of the first version, without their reset: they join their window at its next reading. */
  private readonly unplaced = new Map<string, [number, number][]>()
  private readonly learned = new Map<string, { at: number; backtest: Backtest; profile: UsageProfile | null }>()
  private saveTimer: NodeJS.Timeout | null = null
  /** Nexa's chats at work with an account right now (SessionService); unknown without. */
  activeChats: ((accountId: string) => number) | null = null

  /** `file`: where they are kept (null: only for this run, in tests). */
  constructor(private readonly file: string | null) {
    if (!file) return
    const saved = readJsonGuardedSync<Saved | SavedV1>(file)
    if (saved?.version === 2) {
      for (const [key, list] of Object.entries(saved.readings ?? {})) if (Array.isArray(list)) this.readings.set(key, list.filter(isUsageReading))
    } else if (saved?.version === 1) {
      for (const [key, list] of Object.entries(saved.samples ?? {})) if (Array.isArray(list)) this.unplaced.set(key, list)
    }
  }

  /**
   * Notes the windows' values as read at `at` and gives them back with their forecast. Windows
   * without reset time or of unknown length get none.
   */
  record(accountId: string, at: number, windows: readonly UsageWindow[]): UsageWindow[] {
    const result = windows.map((window) => {
      const length = windowLengthMs(window)
      const start = windowStart(window)
      if (length === null || start === null || !window.resetsAt) return { ...window, forecast: null }
      const key = keyOf(accountId, window.key)
      let history = this.readings.get(key) ?? []
      const old = this.unplaced.get(key)
      if (old) {
        this.unplaced.delete(key)
        const placed = old.filter(([t, p]) => t >= start && Number.isFinite(p)).map(([t, p]): UsageReading => [t, p, window.resetsAt!])
        history = thinReadings([...placed, ...history].sort((a, b) => a[0] - b[0]), at, length)
      }
      history = addReading(history, [at, window.usedPercent, window.resetsAt], length)
      this.readings.set(key, history)
      const { backtest, profile } = this.learn(key, history, length, at)
      const forecast = forecastWindow(window, history, {
        weights: backtest.weights,
        accuracy: backtest.mae === null ? null : { mae: backtest.mae, samples: backtest.samples, leadMs: backtest.leadMs },
        profile,
        activeChats: this.activeChats?.(accountId),
      })
      return { ...window, forecast }
    })
    this.saveSoon()
    return result
  }

  /** A window's readings and the curves of its forecast, for the chart on the usage page. */
  history(accountId: string, window: UsageWindow): WindowHistory {
    const key = keyOf(accountId, window.key)
    const readings = this.readings.get(key) ?? []
    const length = windowLengthMs(window)
    if (length === null || !window.resetsAt || !readings.length) return { readings, curves: null, backtest: null, profile: null }
    const { backtest, profile } = this.learn(key, readings, length, readings.at(-1)![0])
    const curves = forecastCurves(window, readings, {
      weights: backtest.weights,
      accuracy: backtest.mae === null ? null : { mae: backtest.mae, samples: backtest.samples, leadMs: backtest.leadMs },
      profile,
      activeChats: this.activeChats?.(accountId),
    })
    return { readings, curves, backtest, profile }
  }

  /** The backtest's weights and the usual hours of a window, worked out anew now and then. */
  private learn(key: string, history: readonly UsageReading[], length: number, now: number): { backtest: Backtest; profile: UsageProfile | null } {
    const known = this.learned.get(key)
    if (known && now - known.at < LEARN_TTL_MS && now >= known.at) return known
    const next = { at: now, backtest: learnWeights(history, length), profile: usageProfile(history, length) }
    this.learned.set(key, next)
    return next
  }

  /** A removed account's readings go with it. */
  forget(accountId: string): void {
    let gone = false
    for (const map of [this.readings, this.unplaced, this.learned]) {
      for (const key of map.keys()) {
        if (!key.startsWith(`${accountId}\n`)) continue
        map.delete(key)
        gone = true
      }
    }
    if (gone) this.saveSoon()
  }

  async flush(): Promise<void> {
    if (!this.saveTimer) return
    clearTimeout(this.saveTimer)
    this.saveTimer = null
    await this.save()
  }

  private saveSoon(): void {
    if (!this.file || this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.save()
    }, SAVE_DELAY_MS)
  }

  private async save(): Promise<void> {
    if (!this.file) return
    const data: Saved = { version: 2, readings: Object.fromEntries(this.readings) }
    await writeJsonAtomic(this.file, data).catch((error) => console.warn('[usage] readings could not be saved', error))
  }
}

function keyOf(accountId: string, windowKey: string): string {
  return `${accountId}\n${windowKey}`
}
