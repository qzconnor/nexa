import type { SpeedTest } from '@shared/device-info'

/**
 * A speed test of this computer's internet connection against Cloudflare's public test endpoints (those
 * of speed.cloudflare.com): a few empty requests for the latency, then ever larger downloads and uploads
 * until one takes long enough to tell the speed. Nothing but the bytes of the test goes there.
 */

const ORIGIN = 'https://speed.cloudflare.com'
/** Empty requests for the latency; the first one also opens the connection and doesn't count. */
const LATENCY_ROUNDS = 6
/** Sizes tried in turn, until one takes `ENOUGH_MS` or the time of its direction is up. */
const DOWN_SIZES = [100_000, 1_000_000, 10_000_000, 25_000_000, 50_000_000]
const UP_SIZES = [100_000, 1_000_000, 5_000_000, 10_000_000, 25_000_000]
/** A transfer this long tells the speed well enough. */
const ENOUGH_MS = 1_500
/** Shorter transfers are mostly latency: they count only when nothing longer came. */
const MIN_MEASURE_MS = 150
/** The time each direction may take, all in all. */
const DIRECTION_MS = 8_000

export interface SpeedTestDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  now?: () => number
}

export class SpeedTestError extends Error {}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/**
 * Bits a second of the transfers, `[bytes, ms]` each: the best of those long enough to count (or of all,
 * when none was), with the latency taken off a transfer's time as far as it leaves enough of it.
 */
export function bitRate(transfers: readonly (readonly [bytes: number, ms: number])[], latency: number): number {
  const long = transfers.filter(([, ms]) => ms >= MIN_MEASURE_MS)
  let best = 0
  for (const [bytes, ms] of long.length ? long : transfers) {
    const net = ms - latency > ms / 2 ? ms - latency : ms
    if (net > 0) best = Math.max(best, (bytes * 8 * 1000) / net)
  }
  return best
}

export async function runSpeedTest(deps: SpeedTestDeps): Promise<SpeedTest> {
  const now = deps.now ?? (() => performance.now())

  async function timed(url: string, init: RequestInit, timeoutMs: number): Promise<number> {
    const start = now()
    let response: Response
    try {
      response = await deps.fetch(url, { cache: 'no-store', ...init, signal: AbortSignal.timeout(Math.max(1_000, Math.round(timeoutMs))) })
      // The whole body read: the time of a download ends with its last byte.
      await response.arrayBuffer()
    } catch (error) {
      // The cause keeps what really went wrong for the log; the message is what the user reads.
      throw new SpeedTestError(error instanceof Error && error.name === 'TimeoutError' ? 'Zeitüberschreitung' : 'Der Testserver ist nicht erreichbar.', {
        cause: error,
      })
    }
    if (!response.ok) throw new SpeedTestError(`Der Testserver antwortete mit ${response.status}.`)
    return now() - start
  }

  const rounds: number[] = []
  for (let i = 0; i < LATENCY_ROUNDS; i++) rounds.push(await timed(`${ORIGIN}/__down?bytes=0`, {}, 5_000))
  const latency = median(rounds.slice(1))

  async function direction(sizes: readonly number[], transfer: (bytes: number, timeoutMs: number) => Promise<number>): Promise<number> {
    const transfers: [number, number][] = []
    const end = now() + DIRECTION_MS
    for (const bytes of sizes) {
      const left = end - now()
      if (left <= 0) break
      // A size that would surely take longer than what is left isn't begun.
      const last = transfers.at(-1)
      if (last && (last[1] * bytes) / last[0] > left * 1.5) break
      let ms: number
      try {
        ms = await transfer(bytes, left + 2_000)
      } catch (error) {
        // Ran out of time in a large one: the smaller ones tell enough.
        if (transfers.length) break
        throw error
      }
      transfers.push([bytes, ms])
      if (ms >= ENOUGH_MS) break
    }
    return bitRate(transfers, latency)
  }

  const down = await direction(DOWN_SIZES, (bytes, timeoutMs) => timed(`${ORIGIN}/__down?bytes=${bytes}`, {}, timeoutMs))
  const up = await direction(UP_SIZES, (bytes, timeoutMs) =>
    timed(`${ORIGIN}/__up`, { method: 'POST', body: new Uint8Array(bytes), headers: { 'content-type': 'application/octet-stream' } }, timeoutMs),
  )
  return { down, up, latency: Math.round(latency), at: Date.now() }
}
