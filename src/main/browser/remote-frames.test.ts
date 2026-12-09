import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserFrameUpdate } from '@shared/browser'
import { RemoteFrames } from './remote-frames'

/** Pictures are strings here; the page paints when the test says so. */
function setup() {
  const listeners = new Map<string, Set<(image: string) => void>>()
  const shared = new Set<string>(['t1', 't2', 't3', 't4', 't5'])
  const ends = new Map<string, (() => void)[]>()
  /** Tabs made to draw, and what they draw then (none: they still draw nothing). */
  const refreshed: string[] = []
  const drawsWhenMade = new Map<string, string>()
  const logged: string[] = []
  const paint = (tab: string, image: string) => {
    for (const listener of listeners.get(tab) ?? []) listener(image)
  }
  const frames = new RemoteFrames<string>({
    watch: (tab, listener, on) => {
      const set = listeners.get(tab) ?? new Set()
      listeners.set(tab, set)
      if (on) set.add(listener)
      else set.delete(listener)
    },
    refresh: async (tab) => {
      refreshed.push(tab)
      const image = drawsWhenMade.get(tab)
      if (image) paint(tab, image)
    },
    shareable: (tab) => shared.has(tab),
    encode: (image) => (image === 'kaputt' ? null : { url: `data:${image}`, width: 1280, height: 800 }),
    onDeviceEnd: (device, end) => ends.set(device, [...(ends.get(device) ?? []), end]),
    log: (message) => logged.push(message),
  })
  const watching = (tab: string) => listeners.get(tab)?.size ?? 0
  return { frames, paint, watching, shared, ends, refreshed, drawsWhenMade, logged }
}

/** What a promise settled with so far (undefined: still waiting). */
function track<T>(promise: Promise<T>): { value: T | undefined; settled: boolean } {
  const state = { value: undefined as T | undefined, settled: false }
  void promise.then((value) => {
    state.value = value
    state.settled = true
  })
  return state
}

describe('RemoteFrames', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('answers with the first picture the page paints, and watches it while the device asks', async () => {
    const { frames, paint, watching } = setup()
    const ask = track(frames.next('laptop', 't1', null))
    expect(watching('t1')).toBe(1)
    await Promise.resolve()
    expect(ask.settled).toBe(false)
    paint('t1', 'a')
    await Promise.resolve()
    expect(ask.value?.frame.url).toBe('data:a')
    // Still watched for the next ask, until the device stops asking.
    await vi.advanceTimersByTimeAsync(9_000)
    expect(watching('t1')).toBe(1)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(watching('t1')).toBe(0)
  })

  it('sends a picture only once the device has the one before, at most one a second', async () => {
    const { frames, paint } = setup()
    const first = track(frames.next('laptop', 't1', null))
    paint('t1', 'a')
    await Promise.resolve()
    const seq = (first.value as BrowserFrameUpdate).seq
    // Painted meanwhile: only the newest goes, and not before a second has passed.
    paint('t1', 'b')
    paint('t1', 'c')
    const second = track(frames.next('laptop', 't1', seq))
    await vi.advanceTimersByTimeAsync(500)
    expect(second.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(600)
    expect(second.value?.frame.url).toBe('data:c')
    expect(second.value!.seq).toBeGreaterThan(seq)
  })

  it('has the newest picture ready for an ask that knows an older one', async () => {
    const { frames, paint } = setup()
    const first = track(frames.next('laptop', 't1', null))
    paint('t1', 'a')
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(1_500)
    paint('t1', 'b')
    const second = track(frames.next('laptop', 't1', first.value!.seq))
    await Promise.resolve()
    expect(second.value?.frame.url).toBe('data:b')
  })

  it('answers none after a while without a new picture', async () => {
    const { frames, paint } = setup()
    const first = track(frames.next('laptop', 't1', null))
    paint('t1', 'a')
    await Promise.resolve()
    const second = track(frames.next('laptop', 't1', first.value!.seq))
    await vi.advanceTimersByTimeAsync(19_000)
    expect(second.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(second.settled).toBe(true)
    expect(second.value).toBeNull()
  })

  it('sends nothing while the user has the page, not even a picture from before', async () => {
    const { frames, paint, shared } = setup()
    const first = track(frames.next('laptop', 't1', null))
    paint('t1', 'a')
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(1_500)
    paint('t1', 'b')
    shared.delete('t1')
    const second = track(frames.next('laptop', 't1', first.value!.seq))
    paint('t1', 'login')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(second.settled).toBe(false)
    // Handed back: the next picture goes.
    shared.add('t1')
    paint('t1', 'c')
    await Promise.resolve()
    expect(second.value?.frame.url).toBe('data:c')
  })

  it('lets a new ask of the same device for the tab replace the waiting one', async () => {
    const { frames, paint } = setup()
    const first = track(frames.next('laptop', 't1', null))
    const second = track(frames.next('laptop', 't1', null))
    await Promise.resolve()
    expect(first.settled).toBe(true)
    expect(first.value).toBeNull()
    paint('t1', 'a')
    await Promise.resolve()
    expect(second.value?.frame.url).toBe('data:a')
  })

  it('keeps the devices apart', async () => {
    const { frames, paint } = setup()
    const laptop = track(frames.next('laptop', 't1', null))
    const phone = track(frames.next('phone', 't1', null))
    paint('t1', 'a')
    await Promise.resolve()
    expect(laptop.value?.frame.url).toBe('data:a')
    expect(phone.value?.frame.url).toBe('data:a')
  })

  it('ends the pictures of a device that stops watching', async () => {
    const { frames, watching, ends } = setup()
    const ask = track(frames.next('laptop', 't1', null))
    expect(watching('t1')).toBe(1)
    for (const end of ends.get('laptop') ?? []) end()
    await Promise.resolve()
    expect(ask.settled).toBe(true)
    expect(ask.value).toBeNull()
    expect(watching('t1')).toBe(0)
    // A new watch of the device begins anew, and so does its end.
    void frames.next('laptop', 't1', null)
    expect(ends.get('laptop')).toHaveLength(2)
  })

  it('watches at most four tabs for one device', () => {
    const { frames, watching } = setup()
    for (const tab of ['t1', 't2', 't3', 't4', 't5']) void frames.next('laptop', tab, null)
    expect(watching('t1')).toBe(0)
    expect(watching('t5')).toBe(1)
  })

  it('makes a page that draws nothing by itself draw while an ask waits (its window covered or minimized)', async () => {
    const { frames, drawsWhenMade, refreshed, logged } = setup()
    const ask = track(frames.next('laptop', 't1', null))
    await vi.advanceTimersByTimeAsync(2_500)
    // Made to draw each second; it still draws nothing.
    expect(refreshed).toEqual(['t1', 't1'])
    expect(ask.settled).toBe(false)
    drawsWhenMade.set('t1', 'drawn')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(ask.value?.frame.url).toBe('data:drawn')
    expect(logged).toEqual([])
  })

  it('leaves a page that draws by itself alone, and one the user has', async () => {
    const { frames, paint, refreshed, shared } = setup()
    const ask = track(frames.next('laptop', 't1', null))
    await vi.advanceTimersByTimeAsync(500)
    paint('t1', 'a')
    await vi.advanceTimersByTimeAsync(600)
    expect(ask.value?.frame.url).toBe('data:a')
    shared.delete('t1')
    void frames.next('laptop', 't1', ask.value!.seq)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(refreshed).toEqual([])
  })

  it('sends the same picture again only to a device that hasn’t got it', async () => {
    const { frames, paint } = setup()
    const first = track(frames.next('laptop', 't1', null))
    paint('t1', 'a')
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(1_500)
    // Made to draw, the page looks as before: nothing new for the device that has it.
    const second = track(frames.next('laptop', 't1', first.value!.seq))
    paint('t1', 'a')
    await Promise.resolve()
    expect(second.settled).toBe(false)
    paint('t1', 'b')
    await Promise.resolve()
    expect(second.value?.frame.url).toBe('data:b')
    // A device that starts anew gets it all the same.
    await vi.advanceTimersByTimeAsync(1_500)
    const fresh = track(frames.next('laptop', 't1', null))
    await Promise.resolve()
    expect(fresh.value?.frame.url).toBe('data:b')
  })

  it('says in the log once when a page gave no picture at all', async () => {
    const { frames, logged } = setup()
    void frames.next('laptop', 't1', null)
    await vi.advanceTimersByTimeAsync(20_500)
    void frames.next('laptop', 't1', null)
    await vi.advanceTimersByTimeAsync(20_500)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('t1')
  })

  it('skips a picture that cannot be made', async () => {
    const { frames, paint } = setup()
    const ask = track(frames.next('laptop', 't1', null))
    paint('t1', 'kaputt')
    await Promise.resolve()
    expect(ask.settled).toBe(false)
    paint('t1', 'a')
    await Promise.resolve()
    expect(ask.value?.frame.url).toBe('data:a')
  })
})
