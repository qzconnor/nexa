import type { ForecastHorizon, ForecastScenario, UsageForecast, UsageWindow } from './types'
import { samePeriod, type UsageReading } from './usage-history'

/**
 * Where a usage window heads: when it reaches 100 %, how full it is at the reset, how sure that is,
 * and three scenarios (the current pace, the adaptive one, the usual one).
 *
 * The adaptive pace is a weighted average of the pace over several horizons, from the last minute to
 * the whole window (`HORIZONS`). Each horizon counts with
 * - its starting weight (`START_WEIGHTS`), as the backtest over past windows corrected it
 *   (`learnWeights`): a horizon whose forecasts missed less counts more;
 * - how much its readings can tell: whole percents over a minute tell nothing, hundredths do;
 * - what the readings show now: a rise or fall that lasts gives the short horizons more say, a single
 *   spike less, as does a quarter of an hour without use, or several chats at work with the account.
 * A horizon without readings drops out, its weight goes to the others. Long windows (the weeks)
 * follow the user's usual hours (`usageProfile`): the night counts for less than the afternoon.
 *
 * Everything here is an estimate from the readings; the readings themselves are measured.
 */

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export type HorizonKey = ForecastHorizon['key']

export const HORIZONS: readonly { key: HorizonKey; ms: number; label: string }[] = [
  { key: '1m', ms: MINUTE_MS, label: 'Letzte Minute' },
  { key: '5m', ms: 5 * MINUTE_MS, label: 'Letzte 5 Minuten' },
  { key: '15m', ms: 15 * MINUTE_MS, label: 'Letzte 15 Minuten' },
  { key: '1h', ms: HOUR_MS, label: 'Letzte Stunde' },
  { key: '24h', ms: DAY_MS, label: 'Letzte 24 Stunden' },
  // From the window's start: its length differs, it is set per window.
  { key: 'window', ms: 0, label: 'Seit Fensterbeginn' },
]

export type WindowKind = 'short' | 'long'
type Weights = Record<HorizonKey, number>

/** Where the weights start, before the backtest corrects them: windows of hours, and of days (weeks). */
export const START_WEIGHTS: Record<WindowKind, Weights> = {
  short: { '1m': 0.1, '5m': 0.25, '15m': 0.3, '1h': 0.25, '24h': 0, window: 0.1 },
  long: { '1m': 0.05, '5m': 0.1, '15m': 0.15, '1h': 0.2, '24h': 0.3, window: 0.2 },
}

const SHORT_HORIZONS: readonly HorizonKey[] = ['1m', '5m', '15m']
/** The share of the range the forecast gives: 80 % of outcomes fall into it (normal distribution). */
const RANGE_Z = 1.28

/** How long a window lasts: from its minutes (Codex, Anthropic's usage API), else from its key; null when unknown. */
export function windowLengthMs(window: Pick<UsageWindow, 'key' | 'windowMinutes'>): number | null {
  if (window.windowMinutes && window.windowMinutes > 0) return window.windowMinutes * MINUTE_MS
  const key = window.key
  if (key === 'five_hour') return 5 * HOUR_MS
  if (key === 'seven_day' || key.startsWith('seven_day_') || key.startsWith('weekly')) return 7 * DAY_MS
  return null
}

/** The start of a window that resets at `resetsAt`; null for windows of unknown length or without reset. */
export function windowStart(window: Pick<UsageWindow, 'key' | 'windowMinutes' | 'resetsAt'>): number | null {
  const length = windowLengthMs(window)
  return length === null || !window.resetsAt ? null : window.resetsAt - length
}

export function windowKind(length: number): WindowKind {
  return length < DAY_MS ? 'short' : 'long'
}

/** The readings of the period that resets at `reset`, oldest first. */
export function periodReadings(history: readonly UsageReading[], reset: number, length: number): UsageReading[] {
  const start = reset - length
  return history.filter(([t, , r]) => t >= start && t <= reset && samePeriod(r, reset, length))
}

/** How finely readings come: whole percents (Codex, the usage API), tenths, or hundredths (Claude's chats). */
export function readingStep(readings: readonly UsageReading[]): number {
  const recent = readings.slice(-40)
  const whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-6
  if (recent.every(([, p]) => whole(p))) return 1
  if (recent.every(([, p]) => whole(p * 10))) return 0.1
  return 0.01
}

interface Value {
  value: number
  /** How far off it may be: between readings far apart the use may have grown at any moment. */
  spread: number
}

/** The window's use at `t` from the readings of its period, which begins at 0 % at `start`. */
function valueAt(readings: readonly UsageReading[], start: number, t: number): Value {
  if (t <= start) return { value: 0, spread: 0 }
  let lo = 0
  let hi = readings.length - 1
  let at = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (readings[mid]![0] <= t) {
      at = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  const [t1, p1] = at >= 0 ? readings[at]! : [start, 0]
  const next = readings[at + 1]
  if (!next || t1 === t) return { value: p1, spread: 0 }
  const [t2, p2] = next
  const value = p1 + ((p2 - p1) * (t - t1)) / (t2 - t1)
  // The standard deviation of a step that may lie anywhere between the two readings.
  return { value, spread: t2 - t1 > 2 * MINUTE_MS ? Math.abs(p2 - p1) * 0.29 : 0 }
}

interface HorizonRate {
  key: HorizonKey
  /** Percent per ms; null: the horizon reaches back before the window began. */
  rate: number | null
  /** Its standard error (percent per ms). */
  spread: number
  span: number
}

/** The pace of each horizon up to `now`; `current`: the use to measure up to, else the reading's. */
function horizonRates(readings: readonly UsageReading[], start: number, now: number, step: number, current = valueAt(readings, start, now).value): HorizonRate[] {
  return HORIZONS.map(({ key, ms }) => {
    const from = key === 'window' ? start : now - ms
    const span = now - from
    if (span < MINUTE_MS / 2 || (key !== 'window' && from < start)) return { key, rate: null, spread: 0, span }
    const then = valueAt(readings, start, from)
    // Rounded readings at both ends: each off by up to half a step.
    const spread = Math.sqrt((step * step) / 6 + then.spread * then.spread) / span
    return { key, rate: Math.max(0, current - then.value) / span, spread, span }
  })
}

// ---------------------------------------------------------------------------------------------
// The usual hours

/** The pace by hour of the day or of the week (Sunday 0:00 first), in percent per ms. */
export interface UsageProfile {
  period: 'day' | 'week'
  rates: number[]
  /** Hours of readings it was learned from. */
  hours: number
}

function bucketOf(ms: number, period: UsageProfile['period']): number {
  const d = new Date(ms)
  return period === 'week' ? d.getDay() * 24 + d.getHours() : d.getHours()
}

/** The next full hour after `ms`, local time (some zones are half an hour off UTC). */
function nextHour(ms: number): number {
  const d = new Date(ms)
  d.setMinutes(60, 0, 0)
  return d.getTime()
}

/** Readings further apart than this tell nothing about the hours between them: Nexa wasn't running. */
const PROFILE_GAP_MS = 2 * HOUR_MS
/** How much an hour without readings of its own leans on the hour of the day (or the mean): two hours' worth. */
const PROFILE_PRIOR_MS = 2 * HOUR_MS

/**
 * The usual pace by hour, from the readings of the last weeks: what each hour of the week (long
 * windows) or of the day (short ones) used on average. Hours seen rarely lean on the hour of the day,
 * that on the mean. Null while there is too little to go by (three days for a week, half a day else).
 */
export function usageProfile(history: readonly UsageReading[], length: number): UsageProfile | null {
  const period: UsageProfile['period'] = windowKind(length) === 'long' ? 'week' : 'day'
  const size = period === 'week' ? 168 : 24
  const used = new Array<number>(size).fill(0)
  const seen = new Array<number>(size).fill(0)
  const usedHour = new Array<number>(24).fill(0)
  const seenHour = new Array<number>(24).fill(0)
  let total = 0
  let observed = 0
  for (let i = 1; i < history.length; i++) {
    const [t1, p1, r1] = history[i - 1]!
    const [t2, p2, r2] = history[i]!
    const gap = t2 - t1
    if (gap <= 0 || gap > PROFILE_GAP_MS || !samePeriod(r1, r2, length) || p2 < p1 - 1) continue
    const rate = Math.max(0, p2 - p1) / gap
    for (let t = t1; t < t2; ) {
      const end = Math.min(t2, nextHour(t))
      const part = end - t
      const bucket = bucketOf(t, period)
      const hour = new Date(t).getHours()
      used[bucket]! += rate * part
      seen[bucket]! += part
      usedHour[hour]! += rate * part
      seenHour[hour]! += part
      t = end
    }
    total += p2 - p1 > 0 ? p2 - p1 : 0
    observed += gap
  }
  if (observed < (period === 'week' ? 3 * DAY_MS : 12 * HOUR_MS) || total <= 0) return null
  const mean = total / observed
  const ofHour = usedHour.map((u, h) => (u + PROFILE_PRIOR_MS * mean) / (seenHour[h]! + PROFILE_PRIOR_MS))
  const rates = used.map((u, b) => {
    const prior = period === 'week' ? ofHour[b % 24]! : mean
    return (u + PROFILE_PRIOR_MS * prior) / (seen[b]! + PROFILE_PRIOR_MS)
  })
  return { period, rates, hours: Math.round(observed / HOUR_MS) }
}

/** A pace that changes by the hour: `values` per bucket of the profile's period, times `level`. */
interface Shape {
  period: UsageProfile['period']
  values: number[]
}

/**
 * The profile as the shape of the adaptive pace, mean 1. Damped: today may well differ from the usual
 * day, so the quiet hours keep part of the pace.
 */
function shapeOf(profile: UsageProfile): Shape | null {
  const mean = profile.rates.reduce((a, b) => a + b, 0) / profile.rates.length
  if (!(mean > 0)) return null
  return { period: profile.period, values: profile.rates.map((r) => 0.35 + (0.65 * r) / mean) }
}

/** The shape's mean between two times. */
function meanShape(shape: Shape, from: number, to: number): number {
  if (to <= from) return shape.values[bucketOf(from, shape.period)]!
  let sum = 0
  for (let t = from; t < to; ) {
    const end = Math.min(to, nextHour(t))
    sum += shape.values[bucketOf(t, shape.period)]! * (end - t)
    t = end
  }
  return sum / (to - from)
}

/** The use at `to`, going from `percent` at `from` with `level` (percent per ms) spread by `shape`. */
function projectTo(percent: number, from: number, level: number, shape: Shape | null, to: number): number {
  if (to <= from) return percent
  if (!shape) return percent + level * (to - from)
  return percent + level * meanShape(shape, from, to) * (to - from)
}

/** When the use reaches `target` before `until`, going as `projectTo` does; null if it doesn't. */
function timeToReach(percent: number, from: number, level: number, shape: Shape | null, until: number, target = 100): number | null {
  if (percent >= target) return from
  if (!(level > 0)) return null
  if (!shape) {
    const at = from + (target - percent) / level
    return at < until ? Math.round(at) : null
  }
  let p = percent
  for (let t = from; t < until; ) {
    const end = Math.min(until, nextHour(t))
    const rate = level * shape.values[bucketOf(t, shape.period)]!
    const next = p + rate * (end - t)
    if (next >= target) return Math.round(t + (target - p) / rate)
    p = next
    t = end
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// The adaptive pace

export interface AdaptiveOptions {
  /** The starting weights as the backtest corrected them (`learnWeights`); without: `START_WEIGHTS`. */
  weights?: Weights
  /** The usual hours; only windows of days follow them. */
  profile?: UsageProfile | null
  /** Nexa's chats at work with the account right now. */
  activeChats?: number
}

interface Adaptive {
  /** The pace without the usual hours (percent per ms): times the shape, it gives the pace of an hour. */
  level: number
  /** Its standard error. */
  spread: number
  /** The pace of the last minutes, as it goes on unchanged (the scenario „Aktuelles Tempo“). */
  current: number
  horizons: ForecastHorizon[]
  trend: NonNullable<UsageForecast['trend']>
  spike: boolean
  shape: Shape | null
}

function adaptivePace(readings: readonly UsageReading[], start: number, length: number, now: number, step: number, options: AdaptiveOptions): Adaptive | null {
  const kind = windowKind(length)
  const base = options.weights ?? START_WEIGHTS[kind]
  // A pace that would fill a quarter of the window over its length: below it, differences are noise.
  const floor = (0.25 * 100) / length
  const at = (t: number) => valueAt(readings, start, t).value
  const measured = horizonRates(readings, start, now, step)
  const spreadOf = (key: HorizonKey) => measured.find((h) => h.key === key)!.spread

  // A single spike: the last minute (or five) far above the quarter hour before it, in one jump. Its
  // use is there, but its pace isn't taken for the coming hours: every horizon measures up to where
  // the quarter hour's pace (two and a half times) would have led. A rise that lasts soon lifts the
  // quarter hour too and passes.
  let spike: HorizonKey | null = null
  let upTo: number | undefined
  for (const [key, ms] of [['1m', MINUTE_MS], ['5m', 5 * MINUTE_MS]] as const) {
    const edge = now - ms
    const from = Math.max(start, edge - 15 * MINUTE_MS)
    if (edge - from < 5 * MINUTE_MS) continue
    const before = (at(edge) - at(from)) / (edge - from)
    const jump = at(now) - at(edge)
    const cap = 2.5 * Math.max(before, floor)
    if (jump / ms - cap <= 2 * spreadOf(key)) continue
    // Over five minutes, only a jump: most of it within one minute, seen by readings close together.
    if (key === '5m') {
      const inside = readings.filter(([t]) => t > edge && t <= now)
      let largest = 0
      for (let t = edge; t < now; t += MINUTE_MS) largest = Math.max(largest, at(t + MINUTE_MS) - at(t))
      if (inside.length < 3 || largest < 0.6 * jump) continue
    }
    spike = key
    upTo = at(edge) + cap * ms
    break
  }
  const list = upTo === undefined ? measured : horizonRates(readings, start, now, step, upTo)
  const of = Object.fromEntries(list.map((h) => [h.key, h])) as Record<HorizonKey, HorizonRate>
  const rate = (key: HorizonKey) => of[key].rate
  const baseline = rate('1h') ?? rate('window') ?? rate('24h')
  const reference = Math.max(baseline ?? 0, floor)

  const adjust: Weights = { '1m': 1, '5m': 1, '15m': 1, '1h': 1, '24h': 1, window: 1 }
  const boostShort = (factor: number) => SHORT_HORIZONS.forEach((key) => (adjust[key] *= factor))
  if (spike) adjust[spike] *= spike === '1m' ? 0.3 : 0.5

  // A quarter of an hour without use (rounded readings: less than half a step) and no chat at work.
  // Without knowing the chats, only where the pace would have shown in the readings by now.
  const chats = options.activeChats
  const quarter = at(now) - at(now - 15 * MINUTE_MS)
  const visible = (baseline ?? 0) * 15 * MINUTE_MS >= 1.5 * step
  const idle = now - start >= 15 * MINUTE_MS && quarter < step / 2 && (chats === 0 || (chats === undefined && visible))
  const r5 = rate('5m')
  const r15 = rate('15m')
  const recent = r5 !== null && r15 !== null ? 0.4 * r5 + 0.6 * r15 : (r15 ?? r5)
  // A change counts when it is larger than a share of the pace and than the rounding of the readings.
  const beyond = (difference: number, share: number) => difference > Math.max(share, 2 * of['15m'].spread)
  let trend: Adaptive['trend'] = 'steady'
  if (idle) {
    trend = 'idle'
    boostShort(1.5)
  } else if (recent !== null && r15 !== null && baseline !== null) {
    if (beyond(r15 - baseline, baseline * 0.15 + floor / 2) && recent > baseline * 1.25 + floor) trend = 'rising'
    else if (beyond(baseline - r15, baseline * 0.15 + floor / 2) && recent < baseline * 0.75 - floor) trend = 'falling'
    if (trend !== 'steady') boostShort(1.6)
  }
  // Several chats at work with the account: the use grows faster than the hour before says.
  if (chats !== undefined && chats >= 2 && !idle) boostShort(Math.min(2, 1 + 0.3 * (chats - 1)))

  const shape = kind === 'long' && options.profile ? shapeOf(options.profile) : null
  // A horizon's pace without the usual hours it fell into: an hour in the afternoon says more than one at night.
  const deseason = (h: HorizonRate) => (shape ? 1 / Math.max(0.25, meanShape(shape, now - h.span, now)) : 1)

  const parts = list.map((h) => {
    if (h.rate === null) return { h, rate: 0, weight: 0 }
    const quality = 1 / (1 + (h.spread / (0.25 * reference)) ** 2)
    return { h, rate: h.rate * deseason(h), weight: base[h.key] * quality * adjust[h.key] }
  })
  let total = parts.reduce((sum, p) => sum + p.weight, 0)
  if (!(total > 0)) {
    // Nothing the weights allow: the average since the window began, if there is one.
    const window = parts.find((p) => p.h.key === 'window' && p.h.rate !== null)
    if (!window) return null
    window.weight = 1
    total = 1
  }
  for (const p of parts) p.weight /= total
  const level = parts.reduce((sum, p) => sum + p.weight * p.rate, 0)
  const dispersion = parts.reduce((sum, p) => sum + p.weight * (p.rate - level) ** 2, 0)
  const noise = parts.reduce((sum, p) => sum + (p.weight * p.h.spread * deseason(p.h)) ** 2, 0)

  return {
    level,
    spread: Math.sqrt(dispersion + noise),
    // The pace of the last minutes as it is (a spike capped); without them, the last hour's.
    current: idle ? 0 : (recent ?? baseline ?? 0),
    horizons: parts.map((p) => ({ key: p.h.key, ratePerHour: p.h.rate === null ? null : round2(p.h.rate * HOUR_MS), weight: round2(p.weight) })),
    trend,
    spike: spike !== null,
    shape,
  }
}

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100

// ---------------------------------------------------------------------------------------------
// The forecast

export interface ForecastOptions extends AdaptiveOptions {
  /** How far off the forecasts were in the backtest. */
  accuracy?: UsageForecast['accuracy'] | null
}

interface Analysis {
  now: number
  percent: number
  /** The first reading of the window's period. */
  first: number
  start: number
  reset: number
  adaptive: Adaptive
  /** The adaptive level's range (percent per ms). */
  low: number
  high: number
  profile: UsageProfile | null
}

function analyze(window: Pick<UsageWindow, 'key' | 'windowMinutes' | 'resetsAt'>, history: readonly UsageReading[], options: ForecastOptions): Analysis | null {
  const length = windowLengthMs(window)
  const reset = window.resetsAt
  if (length === null || !reset) return null
  const start = reset - length
  const readings = periodReadings(history, reset, length)
  const last = readings.at(-1)
  if (!last) return null
  const [now, percent] = last
  // Too early in the window to tell a pace from the noise.
  if (percent >= 100 || now - start < Math.min(length / 15, 2 * HOUR_MS)) return null
  const adaptive = adaptivePace(readings, start, length, now, readingStep(readings), options)
  if (!adaptive) return null
  // How far off a forecast was in the backtest, as a pace: its mean miss over the lead it looked ahead.
  const missed = options.accuracy && options.accuracy.samples >= 10 ? (1.25 * options.accuracy.mae) / options.accuracy.leadMs : 0
  const spread = Math.sqrt(adaptive.spread ** 2 + missed ** 2)
  return {
    now,
    percent,
    first: readings[0]![0],
    start,
    reset,
    adaptive,
    low: Math.max(0, adaptive.level - RANGE_Z * spread),
    high: adaptive.level + RANGE_Z * spread,
    profile: options.profile ?? null,
  }
}

function scenario(a: Analysis, level: number, shape: Shape | null): ForecastScenario {
  return {
    ratePerHour: round2(level * (shape ? meanShape(shape, a.now, Math.min(a.reset, a.now + HOUR_MS)) : 1) * HOUR_MS),
    exhaustsAt: timeToReach(a.percent, a.now, level, shape, a.reset),
    atReset: round1(projectTo(a.percent, a.now, level, shape, a.reset)),
  }
}

/** The profile's absolute pace as a shape: the usual use, whatever today's pace. */
function usualShape(profile: UsageProfile | null): Shape | null {
  return profile ? { period: profile.period, values: profile.rates } : null
}

/**
 * The forecast for a window from its readings (any periods; those of the current one count). Null
 * without a reset time, at 100 % already, or while there is too little to go by.
 */
export function forecastWindow(window: Pick<UsageWindow, 'key' | 'windowMinutes' | 'resetsAt'>, history: readonly UsageReading[], options: ForecastOptions = {}): UsageForecast | null {
  const a = analyze(window, history, options)
  if (!a) return null
  const length = a.reset - a.start
  const { adaptive } = a
  const main = scenario(a, adaptive.level, adaptive.shape)
  const usual = usualShape(a.profile)

  // How sure: the range against the pace, enough watched of this window, the backtest's misses.
  const floor = (0.25 * 100) / length
  const center = Math.max(adaptive.level, floor)
  const width = (a.high - a.low) / 2 / center
  const watched = a.now - Math.max(a.start, a.first)
  const enough = watched >= Math.min(length / 10, HOUR_MS)
  let reliability: NonNullable<UsageForecast['reliability']> = width < 0.35 && enough ? 'high' : width < 0.8 && enough ? 'medium' : 'low'
  const accuracy = options.accuracy && options.accuracy.samples >= 10 ? options.accuracy : null
  if (accuracy && accuracy.mae / Math.max(0.5, center * accuracy.leadMs) > 0.6) reliability = reliability === 'high' ? 'medium' : 'low'

  return {
    exhaustsAt: main.exhaustsAt,
    atReset: main.atReset,
    ratePerHour: main.ratePerHour,
    basis: adaptive.horizons.some((h) => h.key !== 'window' && h.weight > 0) ? 'adaptive' : 'window',
    range: {
      early: timeToReach(a.percent, a.now, a.high, adaptive.shape, a.reset),
      late: timeToReach(a.percent, a.now, a.low, adaptive.shape, a.reset),
      atResetLow: round1(projectTo(a.percent, a.now, a.low, adaptive.shape, a.reset)),
      atResetHigh: round1(projectTo(a.percent, a.now, a.high, adaptive.shape, a.reset)),
    },
    trend: adaptive.trend,
    reliability,
    spike: adaptive.spike || undefined,
    seasonal: adaptive.shape ? true : undefined,
    horizons: adaptive.horizons,
    scenarios: {
      current: scenario(a, adaptive.current, null),
      ...(usual ? { usual: scenario(a, 1, usual) } : {}),
    },
    accuracy: accuracy ?? undefined,
    at: a.now,
  }
}

/** A curve of the forecast: [time, percent], up to the reset or to 100 %. */
export type ForecastCurve = [number, number][]

export interface ForecastCurves {
  start: number
  reset: number
  now: number
  adaptive: ForecastCurve
  low: ForecastCurve
  high: ForecastCurve
  current: ForecastCurve
  usual: ForecastCurve | null
}

/** The forecast's curves for a chart, `points` along the way from now to the reset. */
export function forecastCurves(window: Pick<UsageWindow, 'key' | 'windowMinutes' | 'resetsAt'>, history: readonly UsageReading[], options: ForecastOptions = {}, points = 64): ForecastCurves | null {
  const a = analyze(window, history, options)
  if (!a) return null
  const curve = (level: number, shape: Shape | null): ForecastCurve => {
    const out: ForecastCurve = []
    for (let i = 0; i <= points; i++) {
      const t = a.now + ((a.reset - a.now) * i) / points
      const p = projectTo(a.percent, a.now, level, shape, t)
      if (p >= 100) {
        const full = timeToReach(a.percent, a.now, level, shape, a.reset + 1) ?? t
        out.push([Math.min(full, t), 100])
        break
      }
      out.push([Math.round(t), round2(p)])
    }
    return out
  }
  const usual = usualShape(a.profile)
  return {
    start: a.start,
    reset: a.reset,
    now: a.now,
    adaptive: curve(a.adaptive.level, a.adaptive.shape),
    low: curve(a.low, a.adaptive.shape),
    high: curve(a.high, a.adaptive.shape),
    current: curve(a.adaptive.current, null),
    usual: usual ? curve(1, usual) : null,
  }
}

// ---------------------------------------------------------------------------------------------
// The backtest

export interface Backtest {
  weights: Weights
  /** The adaptive forecast's mean miss in percentage points, `leadMs` ahead; null without samples. */
  mae: number | null
  samples: number
  leadMs: number
  /** Each horizon's own mean miss, had it decided alone. */
  byHorizon: Partial<Record<HorizonKey, { mae: number; samples: number }>>
}

/** How far ahead the backtest checks: a fifth of the window, at most a day. */
export function backtestLead(length: number): number {
  return Math.min(length / 5, DAY_MS)
}

/** Splits the history into its periods: by reset, or where the use drops (a reset nobody named). */
function periodsOf(history: readonly UsageReading[], length: number): UsageReading[][] {
  const periods: UsageReading[][] = []
  let current: UsageReading[] = []
  for (const reading of history) {
    const last = current.at(-1)
    if (last && (!samePeriod(last[2], reading[2], length) || reading[1] < last[1] - 1)) {
      periods.push(current)
      current = []
    }
    current.push(reading)
  }
  if (current.length) periods.push(current)
  return periods
}

/**
 * Looks back over the past windows: at points along each, what each horizon (and the adaptive mix)
 * would have forecast `backtestLead` ahead, against what came. Horizons that missed less get more
 * weight than they started with; with few samples the weights stay near the start.
 */
export function learnWeights(history: readonly UsageReading[], length: number): Backtest {
  const kind = windowKind(length)
  const start = START_WEIGHTS[kind]
  const lead = backtestLead(length)
  const every = lead / 4
  const samples: { past: UsageReading[]; begin: number; actual: number; percent: number; now: number }[] = []
  const errors = new Map<HorizonKey, { sum: number; n: number }>()

  for (const period of periodsOf(history, length)) {
    const reset = period.find((r) => r[2])?.[2]
    if (!reset || period.length < 3) continue
    const begin = reset - length
    const last = period.at(-1)![0]
    for (let t = Math.max(period[0]![0], begin + Math.min(length / 15, 2 * HOUR_MS)); t + lead <= Math.min(last, reset); t += every) {
      const past = period.filter((r) => r[0] <= t)
      const now = past.at(-1)?.[0]
      if (now === undefined) continue
      const target = now + lead
      // What came, only where readings were close around it.
      const after = period.find((r) => r[0] >= target)
      const before = [...period].reverse().find((r) => r[0] <= target)
      if (!after || !before || after[0] - before[0] > lead / 4) continue
      const percent = past.at(-1)![1]
      if (percent >= 99) continue
      const actual = valueAt(period, begin, target).value
      samples.push({ past, begin, actual, percent, now })
      for (const h of horizonRates(past, begin, now, readingStep(past))) {
        if (h.rate === null) continue
        const miss = Math.abs(Math.min(100, percent + h.rate * lead) - actual)
        const e = errors.get(h.key) ?? { sum: 0, n: 0 }
        e.sum += miss
        e.n++
        errors.set(h.key, e)
      }
    }
  }

  const byHorizon: Backtest['byHorizon'] = {}
  for (const [key, e] of errors) byHorizon[key] = { mae: round2(e.sum / e.n), samples: e.n }
  const maes = Object.values(byHorizon).filter((e) => e.samples >= 8).map((e) => e.mae)
  const best = maes.length ? Math.max(0.25, Math.min(...maes)) : null
  const weights = { ...start }
  if (best !== null) {
    let total = 0
    for (const key of Object.keys(start) as HorizonKey[]) {
      const e = byHorizon[key]
      if (e && e.samples >= 8) {
        // Exponentially less for each multiple of the best miss; with few samples near the start.
        const learned = start[key] * Math.exp(-1.5 * (e.mae / best - 1))
        const trust = e.samples / (e.samples + 24)
        weights[key] = trust * learned + (1 - trust) * start[key]
      }
      total += weights[key]
    }
    if (total > 0) for (const key of Object.keys(weights) as HorizonKey[]) weights[key] = weights[key] / total
  }

  let sum = 0
  let n = 0
  for (const s of samples) {
    const a = adaptivePace(s.past, s.begin, length, s.now, readingStep(s.past), { weights })
    if (!a) continue
    sum += Math.abs(Math.min(100, s.percent + a.level * lead) - s.actual)
    n++
  }
  return { weights, mae: n ? round2(sum / n) : null, samples: n, leadMs: lead, byHorizon }
}
