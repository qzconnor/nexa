import { describe, expect, it } from 'vitest'
import { addReading, HISTORY_KEEP_MS, samePeriod, thinReadings, type UsageReading } from './usage-history'

const SEC = 1000
const MIN = 60 * SEC
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const LENGTH = 5 * HOUR

describe('samePeriod', () => {
  it('takes resets a little apart as one, a window apart as two, an unknown one as any', () => {
    expect(samePeriod(10 * HOUR, 10 * HOUR + 5 * MIN, LENGTH)).toBe(true)
    expect(samePeriod(10 * HOUR, 15 * HOUR, LENGTH)).toBe(false)
    expect(samePeriod(0, 15 * HOUR, LENGTH)).toBe(true)
  })
})

describe('addReading', () => {
  it('leaves out a reading that isn’t newer', () => {
    expect(addReading([[2 * MIN, 10, HOUR]], [2 * MIN, 12, HOUR], LENGTH)).toEqual([[2 * MIN, 10, HOUR]])
  })

  it('moves the newest reading along while the window stands still', () => {
    let history: UsageReading[] = []
    for (let t = 0; t <= 10 * MIN; t += MIN) history = addReading(history, [t, 5, HOUR], LENGTH)
    expect(history).toEqual([[0, 5, HOUR], [10 * MIN, 5, HOUR]])
    history = addReading(history, [11 * MIN, 6, HOUR], LENGTH)
    expect(history.at(-1)).toEqual([11 * MIN, 6, HOUR])
    expect(history).toHaveLength(3)
  })

  it('keeps readings 20 seconds apart while they are recent', () => {
    let history: UsageReading[] = []
    for (let t = 0; t <= MIN; t += 5 * SEC) history = addReading(history, [t, t / SEC, HOUR], LENGTH)
    expect(history.map(([t]) => t / SEC)).toEqual([0, 20, 40, 60])
  })
})

describe('thinReadings', () => {
  it('thins older readings to their tier and drops those older than kept', () => {
    const history: UsageReading[] = []
    for (let t = 0; t <= 3 * DAY; t += MIN) history.push([t, (t / MIN) % 90, 0])
    const now = 3 * DAY
    const kept = thinReadings(history, now, 7 * DAY)
    // The last three hours at every minute (finer than 20 s isn't there), the day before at five.
    const recent = kept.filter(([t]) => now - t <= 3 * HOUR)
    expect(recent.length).toBe(181)
    const day = kept.filter(([t]) => now - t > 3 * HOUR && now - t <= 2 * DAY)
    expect(day.length).toBeLessThan(((2 * DAY - 3 * HOUR) / (5 * MIN)) * 1.05)
    expect(kept.length).toBeLessThan(history.length / 3)
    expect(thinReadings([[0, 1, 0], [HISTORY_KEEP_MS + DAY, 2, 0]], HISTORY_KEEP_MS + DAY, LENGTH)).toEqual([[HISTORY_KEEP_MS + DAY, 2, 0]])
  })

  it('keeps the first and last reading of each period', () => {
    const history: UsageReading[] = [
      [0, 1, 5 * HOUR],
      [MIN, 2, 5 * HOUR],
      [2 * MIN, 3, 5 * HOUR],
      [5 * HOUR + MIN, 1, 10 * HOUR],
    ]
    expect(thinReadings(history, 3 * DAY, LENGTH)).toEqual([[0, 1, 5 * HOUR], [2 * MIN, 3, 5 * HOUR], [5 * HOUR + MIN, 1, 10 * HOUR]])
  })
})
