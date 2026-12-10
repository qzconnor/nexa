import { describe, expect, it } from 'vitest'
import { bitRate, median, runSpeedTest } from './speed-test'

describe('speed test', () => {
  it('takes the median', () => {
    expect(median([5, 1, 3])).toBe(3)
    expect(median([4, 1, 3, 2])).toBe(2.5)
  })

  it('takes the best long transfer, less the latency', () => {
    // 1 MB in 100 ms is mostly latency: the 10 MB in 1 s count.
    expect(
      bitRate(
        [
          [1_000_000, 100],
          [10_000_000, 1010],
        ],
        10,
      ),
    ).toBe(80_000_000)
    // Only short ones: they count.
    expect(bitRate([[100_000, 50]], 0)).toBe(16_000_000)
  })

  it('grows the transfers until one takes long enough', async () => {
    let clock = 0
    const asked: string[] = []
    const fetch = async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${url}`)
      const post = init?.method === 'POST'
      const bytes = post ? ((init?.body as Uint8Array | undefined)?.length ?? 0) : Number(new URL(url).searchParams.get('bytes'))
      // 20 ms latency, 80 Mbit/s down, 20 Mbit/s up; a clock in fractions of a ms, as performance.now() goes.
      clock += 20.25 +(bytes * 8 * 1000) / (post ? 20_000_000 : 80_000_000)
      return new Response(post ? null : new Uint8Array(Math.min(bytes, 16)))
    }
    const result = await runSpeedTest({ fetch, now: () => clock })
    expect(result.latency).toBe(20)
    expect(result.down / 1e6).toBeCloseTo(80, 0)
    expect(result.up / 1e6).toBeCloseTo(20, 0)
    expect(asked.filter((a) => a.startsWith('GET') && !a.endsWith('bytes=0')).length).toBeGreaterThan(1)
  })

  it('fails in words when the server is not there', async () => {
    const fetch = async (): Promise<Response> => {
      throw new TypeError('fetch failed')
    }
    await expect(runSpeedTest({ fetch })).rejects.toThrow('Der Testserver ist nicht erreichbar.')
  })
})
