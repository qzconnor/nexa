import { describe, expect, it } from 'vitest'
import { forecastCurves, forecastWindow, learnWeights, START_WEIGHTS, usageProfile, windowLengthMs, windowStart } from './usage-forecast'
import type { UsageReading } from './usage-history'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

describe('windowLengthMs', () => {
  it('takes the minutes a window names, else knows Claude’s keys', () => {
    expect(windowLengthMs({ key: 'primary', windowMinutes: 300 })).toBe(5 * HOUR)
    expect(windowLengthMs({ key: 'five_hour' })).toBe(5 * HOUR)
    expect(windowLengthMs({ key: 'seven_day_opus' })).toBe(7 * DAY)
    expect(windowLengthMs({ key: 'weekly_model:Opus' })).toBe(7 * DAY)
    expect(windowLengthMs({ key: 'irgendwas' })).toBeNull()
  })

  it('starts a window its length before its reset', () => {
    expect(windowStart({ key: 'five_hour', resetsAt: 10 * HOUR })).toBe(5 * HOUR)
    expect(windowStart({ key: 'five_hour' })).toBeNull()
  })
})

/** Readings of a five-hour window that resets at `reset`, every `every` ms from `from` to `to`, by `pace(t)`. */
function readings(reset: number, from: number, to: number, every: number, percent: (t: number) => number, step = 0.01): UsageReading[] {
  const out: UsageReading[] = []
  for (let t = from; t <= to; t += every) out.push([t, Math.round(percent(t) / step) * step, reset])
  return out
}

describe('forecastWindow', () => {
  const reset = 5 * HOUR
  const window = { key: 'five_hour', resetsAt: reset }

  it('says when the limit comes at a steady pace, with a range around it', () => {
    // 20 % an hour from the window's start; at 3 h it stands at 60 %.
    const history = readings(reset, 10 * MIN, 3 * HOUR, MIN, (t) => (t / HOUR) * 20)
    const forecast = forecastWindow(window, history)!
    expect(forecast.basis).toBe('adaptive')
    expect(forecast.ratePerHour).toBeCloseTo(20, 0)
    expect(forecast.trend).toBe('steady')
    // 40 left at 20 per hour: after the reset, at 100 % just then.
    expect(forecast.atReset).toBeCloseTo(100, 0)
    expect(forecast.range!.atResetLow).toBeLessThanOrEqual(forecast.atReset)
    expect(forecast.range!.atResetHigh).toBeGreaterThanOrEqual(forecast.atReset)
    expect(forecast.reliability).toBe('high')
    expect(forecast.scenarios!.current.ratePerHour).toBeCloseTo(20, 0)
  })

  it('weighs a rise that lasts more than the hour before it', () => {
    // 10 % an hour, then 40 % an hour for the last 30 minutes.
    const pace = (t: number) => (t < 2.5 * HOUR ? (t / HOUR) * 10 : 25 + ((t - 2.5 * HOUR) / HOUR) * 40)
    const forecast = forecastWindow(window, readings(reset, 10 * MIN, 3 * HOUR, MIN, pace))!
    expect(forecast.trend).toBe('rising')
    expect(forecast.ratePerHour).toBeGreaterThan(25)
    expect(forecast.ratePerHour).toBeLessThan(40)
    expect(forecast.exhaustsAt).not.toBeNull()
    const early = forecast.range!.early!
    expect(early).toBeLessThanOrEqual(forecast.exhaustsAt!)
    expect(forecast.range!.late === null || forecast.range!.late >= forecast.exhaustsAt!).toBe(true)
  })

  it('damps a single spike of the last minute', () => {
    const history = readings(reset, 10 * MIN, 3 * HOUR - MIN, MIN, (t) => (t / HOUR) * 10)
    // Ten points in the last minute.
    history.push([3 * HOUR, 40, reset])
    const forecast = forecastWindow(window, history)!
    expect(forecast.spike).toBe(true)
    // Without damping, the minute's 600 % an hour would weigh in with a tenth: 60 more.
    expect(forecast.ratePerHour).toBeLessThan(60)
  })

  it('leans on the quiet when nothing was used for a while and no chat works', () => {
    const pace = (t: number) => Math.min(2 * HOUR, t) / HOUR * 20
    const history = readings(reset, 10 * MIN, 3 * HOUR, MIN, pace)
    const quiet = forecastWindow(window, history, { activeChats: 0 })!
    expect(quiet.trend).toBe('idle')
    expect(quiet.scenarios!.current.ratePerHour).toBe(0)
    const working = forecastWindow(window, history, { activeChats: 1 })!
    expect(working.trend).not.toBe('idle')
  })

  it('gives whole-percent readings over a minute next to no weight', () => {
    const history = readings(reset, 10 * MIN, 3 * HOUR, MIN, (t) => (t / HOUR) * 20, 1)
    const forecast = forecastWindow(window, history)!
    const weight = (key: string) => forecast.horizons!.find((h) => h.key === key)!.weight
    expect(weight('1m')).toBeLessThan(0.02)
    expect(weight('15m')).toBeGreaterThan(weight('1m'))
    expect(forecast.ratePerHour).toBeCloseTo(20, -1)
  })

  it('spreads the weight of horizons without readings over the others', () => {
    // A single reading 30 minutes in: only the average since the window began.
    const forecast = forecastWindow(window, [[30 * MIN, 10, reset]])!
    const weights = forecast.horizons!.filter((h) => h.weight > 0)
    expect(weights.reduce((sum, h) => sum + h.weight, 0)).toBeCloseTo(1, 1)
    expect(forecast.horizons!.find((h) => h.key === '24h')!.weight).toBe(0)
    expect(forecast.ratePerHour).toBeGreaterThan(0)
  })

  it('says nothing too early, at 100 %, or without a reset', () => {
    expect(forecastWindow(window, [[5 * MIN, 1, reset]])).toBeNull()
    expect(forecastWindow(window, [[2 * HOUR, 100, reset]])).toBeNull()
    expect(forecastWindow({ key: 'five_hour' }, [[2 * HOUR, 40, 0]])).toBeNull()
  })

  it('reads only the current period of the history', () => {
    const before = readings(reset - 5 * HOUR, -4 * HOUR, -10 * MIN, 5 * MIN, () => 90)
    const now = readings(reset, 10 * MIN, 3 * HOUR, MIN, (t) => (t / HOUR) * 20)
    expect(forecastWindow(window, [...before, ...now])!.ratePerHour).toBeCloseTo(20, 0)
  })

  it('draws curves that end at 100 % or at the reset', () => {
    const history = readings(reset, 10 * MIN, 3 * HOUR, MIN, (t) => (t / HOUR) * 30)
    const curves = forecastCurves(window, history)!
    expect(curves.adaptive[0]![0]).toBe(3 * HOUR)
    expect(curves.adaptive.at(-1)![1]).toBe(100)
    expect(curves.adaptive.at(-1)![0]).toBeLessThan(reset)
    expect(curves.low.at(-1)![0]).toBeGreaterThanOrEqual(curves.high.at(-1)![0])
  })
})

describe('usageProfile', () => {
  it('learns the usual hours of the day: busy from 9 to 17, quiet at night', () => {
    const start = new Date(2026, 0, 5, 0, 0).getTime()
    const history: UsageReading[] = []
    let percent = 0
    for (let t = start; t < start + 2 * DAY; t += 10 * MIN) {
      const hour = new Date(t).getHours()
      if (hour >= 9 && hour < 17) percent += 1
      history.push([t, percent % 100, 0])
    }
    const profile = usageProfile(history, 5 * HOUR)!
    expect(profile.period).toBe('day')
    expect(profile.rates[12]!).toBeGreaterThan(profile.rates[3]! * 3)
  })

  it('needs half a day of readings', () => {
    expect(usageProfile([[0, 1, 0], [HOUR, 2, 0]], 5 * HOUR)).toBeNull()
  })
})

describe('learnWeights', () => {
  it('trusts the horizons that missed less in past windows', () => {
    const history: UsageReading[] = []
    // Four five-hour windows with a steady pace and readings every minute.
    for (let w = 0; w < 4; w++) {
      const reset = (w + 1) * 5 * HOUR
      history.push(...readings(reset, reset - 5 * HOUR + MIN, reset - MIN, MIN, (t) => ((t - (reset - 5 * HOUR)) / HOUR) * 15))
    }
    const backtest = learnWeights(history, 5 * HOUR)
    expect(backtest.samples).toBeGreaterThan(10)
    expect(backtest.mae).toBeLessThan(2)
    const total = Object.values(backtest.weights).reduce((a, b) => a + b, 0)
    expect(total).toBeCloseTo(1, 5)
    // Twenty-four hours never count for a five-hour window.
    expect(backtest.weights['24h']).toBe(0)
  })

  it('keeps the starting weights without a past to check', () => {
    expect(learnWeights([], 5 * HOUR).weights).toEqual(START_WEIGHTS.short)
  })
})
