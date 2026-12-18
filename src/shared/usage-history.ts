/**
 * The readings of a usage window over time, across its resets: what the forecast (`usage-forecast.ts`)
 * reads its pace from, what the backtest checks its forecasts against, and the curve on the usage page.
 * Each reading names the reset of its window, so a curve can tell where one window ended and the next
 * began. Recent readings stay fine (the forecast's shortest horizon is a minute), older ones are thinned
 * out to what the patterns of the weeks need.
 */

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** A reading of a window: [time in ms, percent, its reset in ms (0: unknown)]. */
export type UsageReading = [number, number, number]

/** How far apart readings stay at least, by their age. Older than the last tier, they go. */
const TIERS: readonly { age: number; spacing: number }[] = [
  { age: 3 * HOUR_MS, spacing: 20 * SECOND_MS },
  { age: 2 * DAY_MS, spacing: 5 * MINUTE_MS },
  { age: 36 * DAY_MS, spacing: 30 * MINUTE_MS },
]

/** How long readings are kept: five weekly windows, for the backtest and the usual hours of a week. */
export const HISTORY_KEEP_MS = TIERS.at(-1)!.age

/** Values closer than this are the same: a window that stands still. */
const SAME_PERCENT = 0.005

function spacingAt(age: number): number {
  return TIERS.find((tier) => age <= tier.age)?.spacing ?? Infinity
}

/**
 * Whether two resets belong to the same period of a window. Sources name them a little apart (the
 * usage API to the fraction of a second, a chat's headers rounded), and a new period resets a whole
 * window length after the last one. An unknown reset (0) goes with any.
 */
export function samePeriod(a: number, b: number, length: number): boolean {
  return !a || !b || Math.abs(a - b) < length / 10
}

/**
 * Adds a reading (oldest first) and thins out the history. One that isn't newer than the last is left
 * out. While a window stands still, the newest of its readings moves along instead of piling up more
 * of the same.
 */
export function addReading(history: readonly UsageReading[], reading: UsageReading, length: number): UsageReading[] {
  const last = history.at(-1)
  if (last && reading[0] <= last[0]) return [...history]
  const before = history.at(-2)
  const still =
    last &&
    before &&
    samePeriod(before[2], reading[2], length) &&
    samePeriod(last[2], reading[2], length) &&
    Math.abs(before[1] - reading[1]) < SAME_PERCENT &&
    Math.abs(last[1] - reading[1]) < SAME_PERCENT
  const next = still ? [...history.slice(0, -1), reading] : [...history, reading]
  return thinReadings(next, reading[0], length)
}

/**
 * The readings worth keeping at `now`: none older than `HISTORY_KEEP_MS`, the rest at least their
 * tier's spacing apart. The first and last reading of each period stay, so a curve keeps its resets.
 */
export function thinReadings(history: readonly UsageReading[], now: number, length: number): UsageReading[] {
  const kept: UsageReading[] = []
  for (let i = 0; i < history.length; i++) {
    const reading = history[i]!
    const age = now - reading[0]
    if (age > HISTORY_KEEP_MS) continue
    const previous = kept.at(-1)
    const next = history[i + 1]
    const edge = !previous || !next || !samePeriod(previous[2], reading[2], length) || !samePeriod(reading[2], next[2], length)
    if (edge || reading[0] - previous[0] >= spacingAt(age)) kept.push(reading)
  }
  return kept
}

export function isUsageReading(value: unknown): value is UsageReading {
  return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number' && Number.isFinite(n))
}
