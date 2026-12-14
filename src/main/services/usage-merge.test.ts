import { describe, expect, it } from 'vitest'
import type { ProviderUsage, UsageWindow } from '@shared/types'
import type { RunUsage } from '../providers/provider'
import { mergeUsage } from './usage-merge'

const NOW = Date.parse('2026-12-14T10:00:00Z')
const FIVE_RESET = Date.parse('2026-12-14T13:20:00.398Z')
const WEEK_RESET = Date.parse('2026-12-15T03:00:00.398Z')

/** What the usage API told, as the provider service keeps it. */
function fromApi(five: number, week: number): ProviderUsage {
  return {
    provider: 'claude',
    accountId: 'team',
    windows: [
      { key: 'five_hour', label: '5 Stunden', usedPercent: five, resetsAt: FIVE_RESET, windowMinutes: 300, forecast: null },
      { key: 'seven_day', label: 'Woche', usedPercent: week, resetsAt: WEEK_RESET, windowMinutes: 10080, forecast: null },
      { key: 'weekly_scoped:Fable', label: 'Fable · Woche', usedPercent: 0, resetsAt: WEEK_RESET, forecast: null },
    ],
    limited: false,
    updatedAt: NOW - 60_000,
    source: 'api',
  }
}

/** A chat's `rate_limit_event`: whole seconds for the resets, no window lengths, no single models. */
function fromChat(five: number, week: number, weekReset = WEEK_RESET): RunUsage {
  return {
    provider: 'claude',
    windows: [
      { key: 'five_hour', label: '5 Stunden', usedPercent: five, resetsAt: Math.floor(FIVE_RESET / 1000) * 1000 },
      { key: 'seven_day', label: 'Woche', usedPercent: week, resetsAt: Math.floor(weekReset / 1000) * 1000 },
    ],
    limited: false,
    updatedAt: NOW,
    source: 'session',
  }
}

const percents = (windows: UsageWindow[]) => windows.map((w) => [w.key, w.usedPercent])

describe('mergeUsage', () => {
  it("doesn't let a chat's reading lower the API's", () => {
    const merged = mergeUsage(fromApi(14.8, 63.9), fromChat(14, 60), NOW)
    expect(percents(merged.windows)).toEqual([
      ['five_hour', 14.8],
      ['seven_day', 63.9],
      ['weekly_scoped:Fable', 0],
    ])
    // Laid over the API's windows, so the next chat's reading is too.
    expect(merged.source).toBe('api')
  })

  it("raises the windows with a chat's reading and keeps what only the API knows", () => {
    const merged = mergeUsage(fromApi(14.8, 63.9), fromChat(16, 65), NOW)
    expect(percents(merged.windows)).toEqual([
      ['five_hour', 16],
      ['seven_day', 65],
      ['weekly_scoped:Fable', 0],
    ])
    expect(merged.windows[1]).toMatchObject({ windowMinutes: 10080, resetsAt: WEEK_RESET })
    expect(merged.windows[1]).not.toHaveProperty('forecast')
    expect(merged.updatedAt).toBe(NOW)
  })

  it("takes a chat's reading of a window that has reset since", () => {
    const later = Date.parse('2026-12-22T03:00:00Z')
    const merged = mergeUsage(fromApi(14.8, 63.9), fromChat(15, 1, later), NOW)
    expect(merged.windows[1]).toMatchObject({ usedPercent: 1, resetsAt: later })
  })

  it("takes the chat's limit as it says", () => {
    expect(mergeUsage(fromApi(14.8, 63.9), { ...fromChat(100, 70), limited: true }, NOW).limited).toBe(true)
  })

  it('keeps the higher value of a window when the API reads less by rounding', () => {
    const known = { ...fromApi(16, 65), source: 'session' as const }
    const reading: RunUsage = { ...fromApi(15.6, 64.4), updatedAt: NOW }
    expect(percents(mergeUsage(known, reading, NOW).windows).slice(0, 2)).toEqual([
      ['five_hour', 16],
      ['seven_day', 65],
    ])
  })

  it('lets the API lower a window by more than rounding (limits reset early)', () => {
    const reading: RunUsage = { ...fromApi(14.8, 10), updatedAt: NOW }
    expect(mergeUsage(fromApi(14.8, 63.9), reading, NOW).windows[1].usedPercent).toBe(10)
  })

  it('takes any reading after the known window has ended', () => {
    const reading: RunUsage = { ...fromApi(0, 63.9), updatedAt: FIVE_RESET + 60_000 }
    expect(mergeUsage(fromApi(14.8, 63.9), reading, FIVE_RESET + 60_000).windows[0].usedPercent).toBe(0)
  })

  it("takes a chat's reading as it is without the API's", () => {
    const reading = fromChat(14, 60)
    expect(mergeUsage(undefined, reading, NOW)).toBe(reading)
    expect(mergeUsage({ ...fromApi(0, 0), windows: [], message: 'Die Usage-API bremst gerade.' }, reading, NOW)).toBe(reading)
  })

  it('leaves the readings of other CLIs alone', () => {
    const known: ProviderUsage = { ...fromApi(50, 50), provider: 'codex' }
    const reading: RunUsage = { ...fromChat(40, 49.5), provider: 'codex' }
    expect(mergeUsage(known, reading, NOW)).toBe(reading)
  })
})
