import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { UsageSamples } from './usage-samples'

const MIN = 60_000
const HOUR = 60 * MIN
const reset = 5 * HOUR
const window = (usedPercent: number) => ({ key: 'five_hour', label: '5 Stunden', usedPercent, resetsAt: reset, windowMinutes: 300 })

describe('UsageSamples', () => {
  let dir: string | null = null
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
    dir = null
  })

  it('gives each window the forecast from its readings, per account', () => {
    const samples = new UsageSamples(null)
    for (let t = 30 * MIN; t <= 2 * HOUR; t += 5 * MIN) samples.record('a', t, [window((t / HOUR) * 20)])
    const [later] = samples.record('a', 2 * HOUR + 5 * MIN, [window(((2 * HOUR + 5 * MIN) / HOUR) * 20)])
    expect(later!.forecast).toMatchObject({ basis: 'adaptive' })
    expect(later!.forecast!.ratePerHour).toBeCloseTo(20, 0)
    // Another account's readings are its own: one reading after 2 h, the average since the start.
    const [other] = samples.record('b', 2 * HOUR, [window(40)])
    expect(other!.forecast!.ratePerHour).toBeCloseTo(20, 0)
    const weights = other!.forecast!.horizons!.map((h) => h.weight)
    expect(other!.forecast!.horizons!.find((h) => h.key === 'window')!.weight).toBe(Math.max(...weights))
  })

  it('tells the forecast how many chats work with the account', () => {
    const samples = new UsageSamples(null)
    samples.activeChats = () => 0
    for (let t = 30 * MIN; t <= 2 * HOUR; t += 5 * MIN) samples.record('a', t, [window(Math.min(t, HOUR) / HOUR * 20)])
    expect(samples.record('a', 2 * HOUR + MIN, [window(20)])[0]!.forecast!.trend).toBe('idle')
  })

  it('gives no forecast to a window it can’t place', () => {
    const [w] = new UsageSamples(null).record('a', HOUR, [{ key: 'primary', label: 'x', usedPercent: 5 }])
    expect(w!.forecast).toBeNull()
  })

  it('gives the curves of a window for the chart', () => {
    const samples = new UsageSamples(null)
    for (let t = 30 * MIN; t <= 2 * HOUR; t += 5 * MIN) samples.record('a', t, [window((t / HOUR) * 30)])
    const history = samples.history('a', window(60))
    expect(history.readings.length).toBeGreaterThan(5)
    expect(history.curves!.adaptive.at(-1)![1]).toBe(100)
  })

  it('keeps the readings over a restart, without those of a removed account', async () => {
    dir = await mkdtemp(join(tmpdir(), 'nexa-usage-'))
    const file = join(dir, 'usage-samples.json')
    const first = new UsageSamples(file)
    first.record('a', 1 * HOUR, [window(10)])
    first.record('gone', 1 * HOUR, [window(10)])
    first.forget('gone')
    await first.flush()
    const saved = JSON.parse(await readFile(file, 'utf8'))
    expect(saved.version).toBe(2)
    expect(Object.keys(saved.readings)).toEqual(['a\nfive_hour'])
    const [w] = new UsageSamples(file).record('a', 2 * HOUR, [window(40)])
    // From 10 % at 1 h to 40 % at 2 h.
    expect(w!.forecast!.horizons!.find((h) => h.key === '1h')!.ratePerHour).toBe(30)
  })

  it('places the readings of the first version in their window at its next reading', async () => {
    dir = await mkdtemp(join(tmpdir(), 'nexa-usage-'))
    const file = join(dir, 'usage-samples.json')
    await writeFile(file, JSON.stringify({ version: 1, samples: { 'a\nfive_hour': [[1 * HOUR, 10]] } }))
    const [w] = new UsageSamples(file).record('a', 2 * HOUR, [window(40)])
    expect(w!.forecast!.horizons!.find((h) => h.key === '1h')!.ratePerHour).toBe(30)
  })
})
