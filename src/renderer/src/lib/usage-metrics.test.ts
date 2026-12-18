import { describe, expect, it } from 'vitest'
import type { UsageRecord } from '@shared/usage-stats'
import { sourceKey } from '@shared/usage-sources'
import { change, compactDuration, filterRecords, formatMetric, formatShare, groupRecords, METRICS, seriesOver, sourceEntries, weekHours } from './usage-metrics'
import { bucketIndex, bucketsOf, compareRange, granularityOf, resolveRange } from './usage-range'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const base = new Date(2026, 11, 14, 10, 0).getTime()

function record(fields: Partial<UsageRecord>): UsageRecord {
  return {
    id: Math.random().toString(36),
    sessionId: 's1',
    projectId: 'p1',
    provider: 'claude',
    accountId: 'a1',
    model: 'opus',
    start: base,
    ts: base + 60_000,
    durationMs: 60_000,
    waitMs: 0,
    status: 'done',
    input: 1000,
    output: 100,
    prompts: 1,
    toolCalls: 2,
    compactions: 0,
    sources: {},
    ...fields,
  }
}

const names = (_d: string, key: string) => key.toUpperCase()

describe('METRICS', () => {
  const records = [
    record({ input: 1000, output: 100, cacheRead: 800, cacheWrite: 100, waitMs: 20_000, context: { used: 50, window: 100 } }),
    record({ sessionId: 's2', provider: 'codex', input: 3000, output: 300, estimated: true, durationMs: 120_000, context: { used: 80, window: 100 } }),
  ]

  it('sums tokens and tells measured from estimated', () => {
    expect(METRICS.tokens.value(records)).toBe(4400)
    expect(METRICS.tokens.basis(records)).toBe('mixed')
    expect(METRICS.tokens.basis(records.slice(0, 1))).toBe('measured')
    expect(METRICS.uncached.value(records)).toBe(100 + 3000)
    expect(METRICS.cacheRead.basis(records)).toBe('mixed')
  })

  it('takes the waiting out of the active time and rates the pace by it', () => {
    expect(METRICS.active.value(records)).toBe(40_000 + 120_000)
    expect(METRICS.tokensPerMinute.value(records)).toBeCloseTo(4400 / (160_000 / 60_000))
    expect(METRICS.tokensPerChat.value(records)).toBe(2200)
  })

  it('averages and peaks the context', () => {
    expect(METRICS.contextAvg.value(records)).toBe(65)
    expect(METRICS.contextPeak.value(records)).toBe(80)
    expect(METRICS.cost.value(records)).toBeNull()
  })
})

describe('grouping and series', () => {
  const records = [record({ provider: 'claude', input: 1000, output: 0 }), record({ provider: 'codex', input: 3000, output: 0, ts: base + 2 * HOUR })]

  it('splits by a dimension with shares', () => {
    const groups = groupRecords(records, 'provider', METRICS.tokens, names)
    expect(groups.map((g) => [g.label, g.share])).toEqual([
      ['CODEX', 75],
      ['CLAUDE', 25],
    ])
  })

  it('filters by the chosen values only', () => {
    expect(filterRecords(records, { providers: ['codex'] })).toHaveLength(1)
    expect(filterRecords(records, { providers: [] })).toHaveLength(2)
  })

  it('spreads a metric over the buckets, as shares when asked', () => {
    const range = { from: base - HOUR, to: base + 3 * HOUR }
    const buckets = bucketsOf(range, 'hour')
    const data = seriesOver(records, buckets, METRICS.tokens, 'provider', names, { percent: true })
    expect(data.series.map((s) => s.label)).toEqual(['CODEX', 'CLAUDE'])
    const withValues = data.rows.filter((row) => (row.s0 as number) + (row.s1 as number) > 0)
    expect(withValues.map((row) => (row.s0 as number) + (row.s1 as number))).toEqual([100, 100])
  })

  it('counts by weekday and hour, Monday first', () => {
    const cells = weekHours(records, METRICS.answers)
    // 14.12.2026 is a Monday.
    expect(cells[0]![10]).toBe(1)
    expect(cells[0]![12]).toBe(1)
  })

  it('adds the sources of the records up, without hidden categories', () => {
    const a = record({ sources: { [sourceKey(['tools', 'Browser', 'Snapshot'])]: 500, [sourceKey(['messages', 'KI-Antworten'])]: 100 } })
    const b = record({ sources: { [sourceKey(['tools', 'Browser', 'Snapshot'])]: 300 } })
    expect(sourceEntries([a, b])).toContainEqual({ path: ['tools', 'Browser', 'Snapshot'], tokens: 800, basis: 'estimated' })
    expect(sourceEntries([a, b], ['tools'])).toHaveLength(1)
  })
})

describe('formatting', () => {
  it('writes values compactly', () => {
    expect(formatMetric('tokens', 1_234_567)).toBe('1,23 Mio.')
    expect(formatMetric('duration', 3 * HOUR + 5 * 60_000)).toBe('3 Std. 5 Min.')
    expect(formatMetric('percent', 12.34)).toBe('12,3 %')
    expect(compactDuration(2 * DAY + 4 * HOUR)).toBe('2 T. 4 Std.')
    expect(change(150, 100)).toBe(50)
    expect(change(150, 0)).toBeNull()
  })

  it('shows shares, a tiny one not as nothing', () => {
    expect(formatShare(42.4)).toBe('42 %')
    expect(formatShare(1.04)).toBe('1 %')
    expect(formatShare(0.03)).toBe('< 0,1 %')
    expect(formatShare(0)).toBe('0 %')
    expect(formatShare(null)).toBe('–')
  })
})

describe('usage-range', () => {
  const now = new Date(2026, 11, 18, 14, 30).getTime()

  it('resolves the presets', () => {
    expect(resolveRange({ preset: 'today' }, now)).toEqual({ from: new Date(2026, 11, 18).getTime(), to: now })
    expect(resolveRange({ preset: '7d' }, now).from).toBe(new Date(2026, 11, 12).getTime())
    expect(resolveRange({ preset: 'week' }, now).from).toBe(new Date(2026, 11, 14).getTime())
    const last = resolveRange({ preset: 'lastMonth' }, now)
    expect(last.from).toBe(new Date(2026, 10, 1).getTime())
    expect(last.to).toBe(new Date(2026, 11, 1).getTime() - 1)
  })

  it('compares with the stretch before of the same kind', () => {
    const today = resolveRange({ preset: 'today' }, now)
    expect(compareRange({ preset: 'today' }, today, { mode: 'previous' })).toEqual({ from: new Date(2026, 11, 17).getTime(), to: new Date(2026, 11, 17, 14, 30).getTime() })
    const week = resolveRange({ preset: '7d' }, now)
    const before = compareRange({ preset: '7d' }, week, { mode: 'previous' })!
    expect(before.to).toBe(week.from - 1)
    expect(compareRange({ preset: '7d' }, week, { mode: 'none' })).toBeNull()
  })

  it('cuts a stretch into buckets and finds them', () => {
    const range = resolveRange({ preset: '7d' }, now)
    expect(granularityOf(range)).toBe('day')
    const buckets = bucketsOf(range)
    expect(buckets).toHaveLength(7)
    expect(bucketIndex(buckets, now)).toBe(6)
    expect(bucketIndex(buckets, range.from - 1)).toBe(-1)
    expect(granularityOf(resolveRange({ preset: 'today' }, now))).toBe('hour')
  })
})
