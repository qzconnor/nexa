import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { useIdleDialogs } from './useIdleDialogs'

let idle: (() => void)[] = []
let scope: EffectScope

beforeEach(() => {
  vi.useFakeTimers()
  idle = []
  scope = effectScope()
  vi.stubGlobal('requestIdleCallback', (cb: () => void) => idle.push(cb))
  vi.stubGlobal('cancelIdleCallback', () => (idle = []))
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setUp() {
  const ready = ref(false)
  const open = ref(false)
  const [a, b, c] = ['A', 'B', 'C'].map((name) => ({ component: { name }, wanted: () => name === 'C' && open.value }))
  const shown = scope.run(() => useIdleDialogs([a!, b!, c!], ready))!
  return { ready, open, names: () => shown.value.map((d) => (d.component as { name: string }).name) }
}

describe('useIdleDialogs', () => {
  it('adds one dialog per idle moment, a while after the window is up', async () => {
    const { ready, names } = setUp()
    vi.advanceTimersByTime(10_000)
    expect(idle).toHaveLength(0)

    ready.value = true
    await nextTick()
    expect(names()).toEqual([])
    vi.advanceTimersByTime(1500)
    expect(names()).toEqual([])
    idle.shift()!()
    expect(names()).toEqual(['A'])
    idle.shift()!()
    idle.shift()!()
    expect(names()).toEqual(['A', 'B', 'C'])
    expect(idle).toHaveLength(0)
  })

  it('adds a dialog that is asked for at once, also from before the window was up, and keeps it', async () => {
    const { ready, open, names } = setUp()
    open.value = true
    await nextTick()
    expect(names()).toEqual([])
    ready.value = true
    await nextTick()
    expect(names()).toEqual(['C'])

    open.value = false
    await nextTick()
    vi.advanceTimersByTime(1500)
    while (idle.length) idle.shift()!()
    expect(names()).toEqual(['C', 'A', 'B'])
  })

  it('stops with its component', async () => {
    const { ready, names } = setUp()
    ready.value = true
    await nextTick()
    scope.stop()
    vi.advanceTimersByTime(1500)
    expect(idle).toHaveLength(0)
    expect(names()).toEqual([])
  })
})
