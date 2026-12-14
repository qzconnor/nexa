import type { ProviderUsage, UsageWindow } from '@shared/types'
import type { RunUsage } from '../providers/provider'

/** Two readings of one window that differ by less than this differ by rounding, not by use. */
const ROUNDING_POINTS = 1.5
/** Reset times of one window period as two sources give them (the API's carries fractions of a second). */
const SAME_RESET_MS = 15 * 60_000

/** Whether two readings of a window belong to the same period of it, so its use can only have grown. */
function samePeriod(known: UsageWindow, reading: UsageWindow, now: number): boolean {
  if (known.resetsAt && known.resetsAt <= now) return false
  if (known.resetsAt && reading.resetsAt) return Math.abs(known.resetsAt - reading.resetsAt) < SAME_RESET_MS
  return true
}

/**
 * A new reading of an account's Claude limits against the one known. They come from two sources
 * that round apart and lag apart: the usage API (polled every few minutes, whole percents or one
 * decimal) and the `rate_limit_event` of every running chat (the headers of its last answer, two
 * decimals of a fraction). Taken as they come, a window jumps back and forth between them (64 %,
 * 63 %, 64 % …). Within one period a window's use only grows, so:
 * - a chat's reading over the API's never lowers a window, it only raises it, and keeps what only
 *   the API knows (the weeks of single models, the windows' lengths);
 * - any other reading lowers one only by more than rounding (Anthropic reset the limits early).
 * Other CLIs read their limits from one source; their readings stand as they come.
 */
export function mergeUsage(known: ProviderUsage | undefined, reading: RunUsage, now = Date.now()): RunUsage {
  if (reading.provider !== 'claude' || !known?.windows.length) return reading
  if (reading.source === 'session' && known.source === 'api') {
    const windows = known.windows.map(({ forecast: _, ...window }) => {
      const fresh = reading.windows.find((w) => w.key === window.key)
      if (!fresh) return window
      if (!samePeriod(window, fresh, now)) return { ...window, usedPercent: fresh.usedPercent, resetsAt: fresh.resetsAt ?? window.resetsAt }
      return { ...window, usedPercent: Math.max(window.usedPercent, fresh.usedPercent) }
    })
    // Still the API's windows, so the next chat's reading is laid over them again.
    return { ...reading, windows, limited: !!reading.limited || windows.some((w) => w.usedPercent >= 100), source: 'api' }
  }
  const windows = reading.windows.map((window) => {
    const before = known.windows.find((w) => w.key === window.key)
    if (!before || !samePeriod(before, window, now)) return window
    const drop = before.usedPercent - window.usedPercent
    return drop > 0 && drop < ROUNDING_POINTS ? { ...window, usedPercent: before.usedPercent } : window
  })
  return { ...reading, windows }
}
