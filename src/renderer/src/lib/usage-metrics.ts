import type { Dimension, MetricId } from '@shared/usage-dashboard'
import { sourcePath, type SourceEntry } from '@shared/usage-sources'
import type { UsageFilter, UsageRecord } from '@shared/usage-stats'
import { bucketIndex, type Bucket } from './usage-range'

/**
 * The figures of the usage page from the records of the turns: what each metric is, how it sums up,
 * splits by provider, account, model, project or chat, and spreads over time. Whether a value is
 * measured (the CLI counted it) or estimated travels along (`Basis`).
 */

export type Basis = 'measured' | 'estimated' | 'mixed' | 'none'
export type MetricUnit = 'tokens' | 'duration' | 'count' | 'percent' | 'usd' | 'perMinute'
export type MetricGroup = 'Tokens' | 'Zeit' | 'Aktivität' | 'Kontext' | 'Effizienz' | 'Kosten'

export interface MetricDef {
  id: MetricId
  label: string
  group: MetricGroup
  unit: MetricUnit
  /** Values add up over turns: they stack, split and give shares. */
  additive: boolean
  description: string
  value: (records: readonly UsageRecord[]) => number | null
  basis: (records: readonly UsageRecord[]) => Basis
}

const sum = (records: readonly UsageRecord[], of: (r: UsageRecord) => number) => records.reduce((total, r) => total + of(r), 0)
const tokensOf = (r: UsageRecord) => r.input + r.output
const activeOf = (r: UsageRecord) => Math.max(0, r.durationMs - r.waitMs)

/** Measured where every record was counted by its CLI, estimated where none was. */
function countedBasis(records: readonly UsageRecord[], estimated: (r: UsageRecord) => boolean): Basis {
  if (!records.length) return 'none'
  const some = records.some(estimated)
  if (!some) return 'measured'
  return records.every(estimated) ? 'estimated' : 'mixed'
}

const tokenBasis = (records: readonly UsageRecord[]) => countedBasis(records, (r) => !!r.estimated)
const cacheBasis = (records: readonly UsageRecord[]) => countedBasis(records, (r) => r.cacheRead === undefined)
const waitBasis = (records: readonly UsageRecord[]) => countedBasis(records, (r) => !!r.waitEstimated)
const measured = (records: readonly UsageRecord[]): Basis => (records.length ? 'measured' : 'none')

function metric(def: MetricDef): MetricDef {
  return def
}

export const METRICS: Record<MetricId, MetricDef> = {
  tokens: metric({
    id: 'tokens',
    label: 'Tokens gesamt',
    group: 'Tokens',
    unit: 'tokens',
    additive: true,
    description: 'Input (mit Cache) und Output aller Turns, wie die CLIs sie zählen.',
    value: (rs) => sum(rs, tokensOf),
    basis: tokenBasis,
  }),
  input: metric({
    id: 'input',
    label: 'Input',
    group: 'Tokens',
    unit: 'tokens',
    additive: true,
    description: 'Alles, was die Anfragen gelesen haben, auch aus dem Cache.',
    value: (rs) => sum(rs, (r) => r.input),
    basis: tokenBasis,
  }),
  uncached: metric({
    id: 'uncached',
    label: 'Input ohne Cache',
    group: 'Tokens',
    unit: 'tokens',
    additive: true,
    description: 'Input, der weder aus dem Cache kam noch in ihn geschrieben wurde. Turns ohne Angabe zum Cache zählen ganz.',
    value: (rs) => sum(rs, (r) => Math.max(0, r.input - (r.cacheRead ?? 0) - (r.cacheWrite ?? 0))),
    basis: cacheBasis,
  }),
  cacheRead: metric({
    id: 'cacheRead',
    label: 'Cache gelesen',
    group: 'Tokens',
    unit: 'tokens',
    additive: true,
    description: 'Input aus dem Prompt-Cache (Claude, Codex); ältere Turns und Antigravity nennen ihn nicht.',
    value: (rs) => sum(rs, (r) => r.cacheRead ?? 0),
    basis: cacheBasis,
  }),
  cacheWrite: metric({
    id: 'cacheWrite',
    label: 'Cache geschrieben',
    group: 'Tokens',
    unit: 'tokens',
    additive: true,
    description: 'Input, den Claude in den Prompt-Cache schrieb.',
    value: (rs) => sum(rs, (r) => r.cacheWrite ?? 0),
    basis: cacheBasis,
  }),
  output: metric({
    id: 'output',
    label: 'Output',
    group: 'Tokens',
    unit: 'tokens',
    additive: true,
    description: 'Was die Modelle geschrieben haben: Antworten, Gedanken, Argumente der Werkzeuge.',
    value: (rs) => sum(rs, (r) => r.output),
    basis: tokenBasis,
  }),
  runtime: metric({
    id: 'runtime',
    label: 'Gesamtlaufzeit',
    group: 'Zeit',
    unit: 'duration',
    additive: true,
    description: 'Wie lange die Turns liefen, vom Prompt bis zum Ende der Antwort.',
    value: (rs) => sum(rs, (r) => r.durationMs),
    basis: measured,
  }),
  active: metric({
    id: 'active',
    label: 'Aktive Arbeitszeit',
    group: 'Zeit',
    unit: 'duration',
    additive: true,
    description: 'Laufzeit ohne die Zeit, in der der Agent auf eine Antwort oder Freigabe wartete.',
    value: (rs) => sum(rs, activeOf),
    basis: waitBasis,
  }),
  wait: metric({
    id: 'wait',
    label: 'Wartezeit',
    group: 'Zeit',
    unit: 'duration',
    additive: true,
    description: 'Zeit, in der Turns auf dich warteten (Rückfragen, Freigaben, Pläne).',
    value: (rs) => sum(rs, (r) => r.waitMs),
    basis: waitBasis,
  }),
  prompts: metric({
    id: 'prompts',
    label: 'Nachrichten',
    group: 'Aktivität',
    unit: 'count',
    additive: true,
    description: 'Deine Prompts, auch die, die du während der Arbeit nachgeschickt hast.',
    value: (rs) => sum(rs, (r) => r.prompts),
    basis: measured,
  }),
  answers: metric({
    id: 'answers',
    label: 'Antworten',
    group: 'Aktivität',
    unit: 'count',
    additive: true,
    description: 'Abgeschlossene Turns der Agenten.',
    value: (rs) => rs.length,
    basis: measured,
  }),
  toolCalls: metric({
    id: 'toolCalls',
    label: 'Tool-Aufrufe',
    group: 'Aktivität',
    unit: 'count',
    additive: true,
    description: 'Werkzeuge, die die Agenten aufgerufen haben, auch die ihrer Subagents.',
    value: (rs) => sum(rs, (r) => r.toolCalls),
    basis: measured,
  }),
  chats: metric({
    id: 'chats',
    label: 'Aktive Chats',
    group: 'Aktivität',
    unit: 'count',
    additive: false,
    description: 'Chats mit mindestens einem Turn im Zeitraum.',
    value: (rs) => new Set(rs.map((r) => r.sessionId)).size,
    basis: measured,
  }),
  contextAvg: metric({
    id: 'contextAvg',
    label: 'Ø Kontextbelegung',
    group: 'Kontext',
    unit: 'percent',
    additive: false,
    description: 'Wie voll der Kontext am Ende der Turns im Schnitt war.',
    value: (rs) => {
      const known = rs.filter((r) => r.context && r.context.window > 0)
      return known.length ? sum(known, (r) => (r.context!.used / r.context!.window) * 100) / known.length : null
    },
    basis: (rs) => (rs.some((r) => r.context) ? 'measured' : 'none'),
  }),
  contextPeak: metric({
    id: 'contextPeak',
    label: 'Höchste Kontextbelegung',
    group: 'Kontext',
    unit: 'percent',
    additive: false,
    description: 'Der vollste Kontext am Ende eines Turns.',
    value: (rs) => {
      const known = rs.filter((r) => r.context && r.context.window > 0)
      return known.length ? Math.max(...known.map((r) => (r.context!.used / r.context!.window) * 100)) : null
    },
    basis: (rs) => (rs.some((r) => r.context) ? 'measured' : 'none'),
  }),
  compactions: metric({
    id: 'compactions',
    label: 'Komprimierungen',
    group: 'Kontext',
    unit: 'count',
    additive: true,
    description: 'Wie oft die CLIs den Kontext zusammengefasst haben.',
    value: (rs) => sum(rs, (r) => r.compactions),
    basis: measured,
  }),
  tokensPerMinute: metric({
    id: 'tokensPerMinute',
    label: 'Tokens pro Minute',
    group: 'Effizienz',
    unit: 'perMinute',
    additive: false,
    description: 'Verbrauchsgeschwindigkeit: Tokens je Minute aktiver Arbeit.',
    value: (rs) => {
      const minutes = sum(rs, activeOf) / 60_000
      return minutes > 0 ? sum(rs, tokensOf) / minutes : null
    },
    basis: tokenBasis,
  }),
  tokensPerAnswer: metric({
    id: 'tokensPerAnswer',
    label: 'Tokens pro Antwort',
    group: 'Effizienz',
    unit: 'tokens',
    additive: false,
    description: 'Tokens je abgeschlossenem Turn.',
    value: (rs) => (rs.length ? sum(rs, tokensOf) / rs.length : null),
    basis: tokenBasis,
  }),
  tokensPerChat: metric({
    id: 'tokensPerChat',
    label: 'Tokens pro Aufgabe',
    group: 'Effizienz',
    unit: 'tokens',
    additive: false,
    description: 'Tokens je Chat mit Turns im Zeitraum (ein Chat steht für eine Aufgabe).',
    value: (rs) => {
      const chats = new Set(rs.map((r) => r.sessionId)).size
      return chats ? sum(rs, tokensOf) / chats : null
    },
    basis: tokenBasis,
  }),
  cost: metric({
    id: 'cost',
    label: 'Kosten (API-Preise)',
    group: 'Kosten',
    unit: 'usd',
    additive: true,
    description: 'Was die Turns zu API-Preisen gekostet hätten, wie Claude Code es meldet. Abos rechnen anders; Codex und Antigravity nennen keine Kosten.',
    value: (rs) => (rs.some((r) => r.costUsd !== undefined) ? sum(rs, (r) => r.costUsd ?? 0) : null),
    basis: (rs) => countedBasis(rs, (r) => r.costUsd === undefined),
  }),
}

export const METRIC_GROUPS: readonly MetricGroup[] = ['Tokens', 'Zeit', 'Aktivität', 'Kontext', 'Effizienz', 'Kosten']

const integer = new Intl.NumberFormat('de', { maximumFractionDigits: 0 })
const decimal = new Intl.NumberFormat('de', { maximumFractionDigits: 1 })
const money = new Intl.NumberFormat('de', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })

/** 1.234, 12,3 k, 1,23 Mio. */
export function compactNumber(n: number): string {
  const abs = Math.abs(n)
  if (abs < 10_000) return integer.format(n)
  if (abs < 1_000_000) return `${decimal.format(n / 1000)} k`
  if (abs < 1_000_000_000) return `${new Intl.NumberFormat('de', { maximumFractionDigits: 2 }).format(n / 1_000_000)} Mio.`
  return `${new Intl.NumberFormat('de', { maximumFractionDigits: 2 }).format(n / 1_000_000_000)} Mrd.`
}

/** A stretch of time compactly: „45 s“, „12 Min.“, „3 Std. 5 Min.“, „2 T. 4 Std.“. */
export function compactDuration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} Min.`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return minutes % 60 ? `${hours} Std. ${minutes % 60} Min.` : `${hours} Std.`
  const days = Math.floor(hours / 24)
  return hours % 24 ? `${days} T. ${hours % 24} Std.` : `${days} T.`
}

export function formatMetric(unit: MetricUnit, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '–'
  switch (unit) {
    case 'tokens':
    case 'count':
      return compactNumber(Math.round(value))
    case 'duration':
      return compactDuration(value)
    case 'percent':
      return `${decimal.format(value)} %`
    case 'usd':
      return money.format(value)
    case 'perMinute':
      return `${compactNumber(Math.round(value))}/Min.`
  }
}

export function formatShare(share: number | null): string {
  if (share === null || !Number.isFinite(share)) return '–'
  // Something, if very little: not „0 %“.
  if (share > 0 && share < 0.05) return '< 0,1 %'
  return `${share < 10 && share > 0 ? decimal.format(share) : integer.format(Math.round(share))} %`
}

/** Applies a view's filter: what isn't chosen in a list that has choices, goes. */
export function filterRecords(records: readonly UsageRecord[], filter: UsageFilter): UsageRecord[] {
  const has = <T>(list: readonly T[] | undefined, value: T | undefined) => !list?.length || (value !== undefined && list.includes(value))
  return records.filter(
    (r) =>
      has(filter.providers, r.provider) &&
      has(filter.accounts, r.accountId) &&
      has(filter.models, r.model ?? '') &&
      has(filter.projects, r.projectId) &&
      has(filter.chats, r.sessionId),
  )
}

export function filterCount(filter: UsageFilter): number {
  return (['providers', 'accounts', 'models', 'projects', 'chats'] as const).reduce((n, key) => n + (filter[key]?.length ? 1 : 0), 0)
}

/** A record's value of a dimension; the model of a turn without one is the CLI's default (''). */
export function dimensionKey(record: UsageRecord, dimension: Dimension): string {
  switch (dimension) {
    case 'provider':
      return record.provider
    case 'account':
      return record.accountId ?? ''
    case 'model':
      return record.model ?? ''
    case 'project':
      return record.projectId
    case 'chat':
      return record.sessionId
  }
}

export const DIMENSION_LABELS: Record<Dimension, string> = {
  provider: 'Anbieter',
  account: 'Account',
  model: 'Modell',
  project: 'Projekt',
  chat: 'Chat',
}

/** Names of the values of each dimension. */
export type DimensionNames = (dimension: Dimension, key: string) => string

export interface Group {
  key: string
  label: string
  records: UsageRecord[]
  value: number
  /** Of all groups' values, in percent (additive metrics only). */
  share: number | null
}

/** The records split by a dimension, the largest value first. */
export function groupRecords(records: readonly UsageRecord[], dimension: Dimension, def: MetricDef, names: DimensionNames): Group[] {
  const byKey = new Map<string, UsageRecord[]>()
  for (const r of records) {
    const key = dimensionKey(r, dimension)
    const list = byKey.get(key)
    if (list) list.push(r)
    else byKey.set(key, [r])
  }
  const groups = [...byKey].map(([key, list]) => ({ key, label: names(dimension, key), records: list, value: def.value(list) ?? 0, share: null as number | null }))
  const total = groups.reduce((a, g) => a + g.value, 0)
  if (def.additive && total > 0) for (const g of groups) g.share = (g.value / total) * 100
  return groups.sort((a, b) => b.value - a.value)
}

export interface SeriesData {
  /** Rows for the chart: `x` the bucket's label, one column per series. */
  rows: Record<string, string | number>[]
  series: { key: string; label: string }[]
}

/**
 * A metric over time, split into series by a dimension (the largest `max`, the rest as „Sonstige“).
 * `percent`: each bucket's series as shares of it (additive metrics).
 */
export function seriesOver(
  records: readonly UsageRecord[],
  buckets: readonly Bucket[],
  def: MetricDef,
  split: Dimension | 'none',
  names: DimensionNames,
  options: { percent?: boolean; max?: number; compare?: { records: readonly UsageRecord[]; buckets: readonly Bucket[] } } = {},
): SeriesData {
  const max = options.max ?? 6
  const top = split === 'none' ? [] : groupRecords(records, split, def, names).slice(0, max)
  const topKeys = new Set(top.map((g) => g.key))
  const series =
    split === 'none'
      ? [{ key: 'value', label: def.label }]
      : [...top.map((g, i) => ({ key: `s${i}`, label: g.label, of: g.key })), ...(topKeys.size < new Set(records.map((r) => dimensionKey(r, split))).size ? [{ key: 'rest', label: 'Sonstige' }] : [])]
  const seriesKey = (r: UsageRecord) => {
    if (split === 'none') return 'value'
    const k = dimensionKey(r, split)
    const index = top.findIndex((g) => g.key === k)
    return index >= 0 ? `s${index}` : 'rest'
  }
  const perBucket: Map<string, UsageRecord[]>[] = buckets.map(() => new Map())
  for (const r of records) {
    const i = bucketIndex(buckets, r.ts)
    if (i < 0) continue
    const key = seriesKey(r)
    const map = perBucket[i]!
    const list = map.get(key)
    if (list) list.push(r)
    else map.set(key, [r])
  }
  const compareBuckets = options.compare ? options.compare.buckets.map(() => [] as UsageRecord[]) : null
  if (options.compare && compareBuckets) {
    for (const r of options.compare.records) {
      const i = bucketIndex(options.compare.buckets, r.ts)
      if (i >= 0) compareBuckets[i]!.push(r)
    }
  }
  const rows = buckets.map((bucket, i) => {
    const row: Record<string, string | number> = { x: bucket.label }
    let total = 0
    for (const s of series) {
      const value = def.value(perBucket[i]!.get(s.key) ?? []) ?? 0
      row[s.key] = value
      total += value
    }
    if (options.percent && def.additive && total > 0) for (const s of series) row[s.key] = ((row[s.key] as number) / total) * 100
    if (compareBuckets) row.compare = def.value(compareBuckets[i] ?? []) ?? 0
    return row
  })
  return {
    rows,
    series: [...series.map(({ key, label }) => ({ key, label })), ...(compareBuckets ? [{ key: 'compare', label: 'Vergleichszeitraum' }] : [])],
  }
}

/** The metric by weekday (Monday first) and hour: when the work happens. */
export function weekHours(records: readonly UsageRecord[], def: MetricDef): number[][] {
  const cells: UsageRecord[][][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => []))
  for (const r of records) {
    const d = new Date(r.ts)
    cells[(d.getDay() + 6) % 7]![d.getHours()]!.push(r)
  }
  return cells.map((day) => day.map((cell) => (cell.length ? (def.value(cell) ?? 0) : 0)))
}

/** The tokens of the records by source (estimated), for the tree; categories in `hidden` left out. */
export function sourceEntries(records: readonly UsageRecord[], hidden: readonly string[] = []): SourceEntry[] {
  const totals = new Map<string, number>()
  for (const r of records) for (const [key, tokens] of Object.entries(r.sources)) totals.set(key, (totals.get(key) ?? 0) + tokens)
  const out: SourceEntry[] = []
  for (const [key, tokens] of totals) {
    const path = sourcePath(key)
    if (hidden.includes(path[0]!)) continue
    out.push({ path, tokens, basis: 'estimated' })
  }
  return out
}

/** How a value changed against the one compared with, in percent; null where that tells nothing. */
export function change(value: number | null, before: number | null): number | null {
  if (value === null || before === null || before === 0) return null
  return ((value - before) / Math.abs(before)) * 100
}
