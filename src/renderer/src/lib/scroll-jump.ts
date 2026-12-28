/**
 * A glide of a scroll container to an element in it, for a jump to a place far away in a long chat:
 * gliding over dozens of screens would only blur, so most of the way is skipped at once and the last
 * screens glide, slowing down as the element arrives.
 */

/** How many heights of the view the glide covers at most; the rest of the way is skipped. */
const GLIDE_SCREENS = 1.5
const MIN_MS = 260
const MAX_MS = 560
/** The most time one frame moves the glide on (ms): two frames at 60 Hz. */
const MAX_STEP_MS = 32
/** How long the element is held in place once it arrived: what came near above it is laid out only then (content-visibility). */
const SETTLE_MS = 250

export interface JumpPlan {
  /** Skipped at once, before the glide (px, signed as the way). */
  skip: number
  /** Glided (px, signed). */
  glide: number
  /** How long the glide takes (ms). */
  duration: number
}

/** How to cover `distance` (px, down positive) in a view `height` px tall. */
export function planJump(distance: number, height: number): JumpPlan {
  const reach = Math.max(1, height) * GLIDE_SCREENS
  const glide = Math.abs(distance) > reach ? Math.sign(distance) * reach : distance
  const share = Math.min(1, Math.abs(glide) / reach)
  return { skip: distance - glide, glide, duration: Math.round(MIN_MS + (MAX_MS - MIN_MS) * share) }
}

/** Fast away, gently in. */
export function easeOutQuart(t: number): number {
  return 1 - (1 - t) ** 4
}

export interface GlideOptions {
  /** Space (px) left above the element in the view. */
  margin?: number
  /** At once, without the glide (reduced motion). */
  instant?: boolean
  /** Called once the element arrived, unless the glide was stopped. */
  done?: () => void
}

/**
 * Glides `viewport` until `target` stands `margin` below its top, or as far as the content goes.
 * Steered by where the element stands on screen in every frame, not by a scroll position worked out
 * at the start: content that comes in above it meanwhile (an older page) or a scroll position
 * corrected for it doesn't throw it off. The user's wheel, a touch or a press on the view ends it.
 * Returns what stops it.
 */
export function glideTo(viewport: HTMLElement, target: HTMLElement, options: GlideOptions = {}): () => void {
  const margin = options.margin ?? 0
  const offset = (): number => target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - margin
  const maxTop = (): number => viewport.scrollHeight - viewport.clientHeight
  /** The way to go (px, down positive), as far as the content lets the view. */
  const way = (): number => Math.min(maxTop(), Math.max(0, viewport.scrollTop + offset())) - viewport.scrollTop

  let frame = 0
  let stopped = false
  const stop = (): void => {
    if (stopped) return
    stopped = true
    cancelAnimationFrame(frame)
    viewport.removeEventListener('wheel', stop)
    viewport.removeEventListener('touchstart', stop)
    viewport.removeEventListener('pointerdown', stop)
  }

  const plan = planJump(way(), viewport.clientHeight)
  // Without the glide it stands there at once, but is held in place all the same.
  const instant = options.instant || Math.abs(plan.glide) < 1
  const duration = instant ? 0 : plan.duration
  viewport.scrollTop += instant ? plan.skip + plan.glide : plan.skip
  viewport.addEventListener('wheel', stop, { passive: true })
  viewport.addEventListener('touchstart', stop, { passive: true })
  viewport.addEventListener('pointerdown', stop)

  // Where the element stands now, and where it is to stand at the end (both from the view's top).
  const from = offset()
  const to = instant ? from : from - plan.glide
  let elapsed = 0
  let last: number | null = null
  let arrived = instant
  if (instant) options.done?.()
  const step = (now: number): void => {
    if (stopped) return
    // Gone meanwhile (another chat, a rewind): nowhere to glide to.
    if (!target.isConnected) return stop()
    // A long frame (a page laid out, pictures decoded) only holds the glide up instead of leaping ahead.
    elapsed += last === null ? 0 : Math.min(now - last, MAX_STEP_MS)
    last = now
    const t = duration ? Math.min(1, elapsed / duration) : 1
    const wanted = from + (to - from) * easeOutQuart(t)
    viewport.scrollTop += offset() - wanted
    if (t === 1 && !arrived) {
      arrived = true
      options.done?.()
    }
    if (elapsed < duration + SETTLE_MS) frame = requestAnimationFrame(step)
    else stop()
  }
  frame = requestAnimationFrame(step)
  return stop
}
