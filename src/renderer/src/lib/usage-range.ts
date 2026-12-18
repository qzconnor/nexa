import type { CompareSpec, RangePreset, RangeSpec } from '@shared/usage-dashboard'

/** A stretch of time, both ends included (ms). */
export interface TimeRange {
  from: number
  to: number
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

export const RANGE_PRESETS: readonly { value: RangePreset; label: string }[] = [
  { value: 'today', label: 'Heute' },
  { value: 'yesterday', label: 'Gestern' },
  { value: '24h', label: 'Letzte 24 Stunden' },
  { value: '7d', label: 'Letzte 7 Tage' },
  { value: '30d', label: 'Letzte 30 Tage' },
  { value: '90d', label: 'Letzte 90 Tage' },
  { value: 'week', label: 'Diese Woche' },
  { value: 'month', label: 'Dieser Monat' },
  { value: 'lastMonth', label: 'Letzter Monat' },
  { value: 'custom', label: 'Eigener Zeitraum' },
]

export function startOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function endOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}

function addDays(ms: number, days: number): number {
  const d = new Date(ms)
  d.setDate(d.getDate() + days)
  return d.getTime()
}

function addMonths(ms: number, months: number): number {
  const d = new Date(ms)
  const day = d.getDate()
  d.setDate(1)
  d.setMonth(d.getMonth() + months)
  // The 31st of a shorter month: its last day.
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  d.setDate(Math.min(day, last))
  return d.getTime()
}

function startOfMonth(ms: number): number {
  const d = new Date(startOfDay(ms))
  d.setDate(1)
  return d.getTime()
}

/** Monday of the week (German weeks begin on Monday). */
function startOfWeek(ms: number): number {
  const d = new Date(startOfDay(ms))
  return addDays(d.getTime(), -((d.getDay() + 6) % 7))
}

/** The times a view's stretch stands for, now. */
export function resolveRange(spec: RangeSpec, now = Date.now()): TimeRange {
  const today = startOfDay(now)
  switch (spec.preset) {
    case 'today':
      return { from: today, to: now }
    case 'yesterday':
      return { from: addDays(today, -1), to: today - 1 }
    case '24h':
      return { from: now - DAY_MS, to: now }
    case '7d':
      return { from: addDays(today, -6), to: now }
    case '30d':
      return { from: addDays(today, -29), to: now }
    case '90d':
      return { from: addDays(today, -89), to: now }
    case 'week':
      return { from: startOfWeek(now), to: now }
    case 'month':
      return { from: startOfMonth(now), to: now }
    case 'lastMonth': {
      const first = startOfMonth(now)
      return { from: addMonths(first, -1), to: first - 1 }
    }
    case 'custom': {
      const from = startOfDay(spec.from ?? today)
      return { from, to: Math.max(from, endOfDay(spec.to ?? now)) }
    }
  }
}

/**
 * The stretch to compare with: the one before of the same kind (yesterday up to the same hour, the
 * week before, the month before), or one of the user's.
 */
export function compareRange(spec: RangeSpec, range: TimeRange, compare: CompareSpec): TimeRange | null {
  if (compare.mode === 'none') return null
  if (compare.mode === 'custom') return { from: startOfDay(compare.from), to: endOfDay(compare.to) }
  switch (spec.preset) {
    case 'today':
    case 'yesterday':
      return { from: addDays(range.from, -1), to: addDays(range.to, -1) }
    case 'week':
      return { from: addDays(range.from, -7), to: addDays(range.to, -7) }
    case 'month':
    case 'lastMonth':
      return { from: addMonths(range.from, -1), to: Math.min(addMonths(range.to, -1), range.from - 1) }
    default: {
      const length = range.to - range.from + 1
      return { from: range.from - length, to: range.from - 1 }
    }
  }
}

export type Granularity = 'hour' | 'day' | 'week'

/** Hours up to two days, days up to four months, weeks beyond. */
export function granularityOf(range: TimeRange): Granularity {
  const span = range.to - range.from
  return span <= 2 * DAY_MS + HOUR_MS ? 'hour' : span <= 120 * DAY_MS ? 'day' : 'week'
}

export interface Bucket {
  start: number
  end: number
  label: string
}

const hourFormat = new Intl.DateTimeFormat('de', { hour: '2-digit', minute: '2-digit' })
const dayFormat = new Intl.DateTimeFormat('de', { day: '2-digit', month: '2-digit' })
const weekdayFormat = new Intl.DateTimeFormat('de', { weekday: 'short', day: '2-digit', month: '2-digit' })

/** The stretch cut into hours, days or weeks, each with its label for an axis. */
export function bucketsOf(range: TimeRange, granularity = granularityOf(range)): Bucket[] {
  const out: Bucket[] = []
  let start = granularity === 'hour' ? new Date(range.from).setMinutes(0, 0, 0) : granularity === 'day' ? startOfDay(range.from) : startOfWeek(range.from)
  const multiDay = range.to - range.from > DAY_MS
  while (start <= range.to && out.length < 1000) {
    const next = granularity === 'hour' ? start + HOUR_MS : addDays(start, granularity === 'day' ? 1 : 7)
    const label =
      granularity === 'hour'
        ? multiDay && new Date(start).getHours() === 0
          ? dayFormat.format(start)
          : hourFormat.format(start)
        : granularity === 'day' && range.to - range.from <= 8 * DAY_MS
          ? weekdayFormat.format(start)
          : dayFormat.format(start)
    out.push({ start, end: next - 1, label })
    start = next
  }
  return out
}

/** The bucket a time falls into; -1 outside. */
export function bucketIndex(buckets: readonly Bucket[], ts: number): number {
  let lo = 0
  let hi = buckets.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const b = buckets[mid]!
    if (ts < b.start) hi = mid - 1
    else if (ts > b.end) lo = mid + 1
    else return mid
  }
  return -1
}

const shortDate = new Intl.DateTimeFormat('de', { day: 'numeric', month: 'short' })
const shortDateYear = new Intl.DateTimeFormat('de', { day: 'numeric', month: 'short', year: 'numeric' })

/** A stretch in words: „12. Dez. – 18. Dez.“, the year where it isn't this one. */
export function rangeText(range: TimeRange, now = Date.now()): string {
  const year = new Date(now).getFullYear()
  const format = (ms: number) => (new Date(ms).getFullYear() === year ? shortDate : shortDateYear).format(ms)
  const from = format(range.from)
  const to = format(range.to)
  if (from === to) return range.to - range.from < DAY_MS - 1 && startOfDay(range.from) !== range.from ? `${from}, ${hourFormat.format(range.from)}–${hourFormat.format(range.to)}` : from
  return `${from} – ${to}`
}

export function presetLabel(spec: RangeSpec, range: TimeRange): string {
  if (spec.preset === 'custom') return rangeText(range)
  return RANGE_PRESETS.find((p) => p.value === spec.preset)?.label ?? rangeText(range)
}

/** A date as the value of an `<input type="date">` and back. */
export function dateInputValue(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function dateFromInput(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null
}
