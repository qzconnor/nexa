import { describe, expect, it } from 'vitest'
import { ref, toRaw } from 'vue'
import { keepSame, keepSet } from './kept-identity'

const entry = (id: string, title = id, tags: string[] = []) => ({ id, title, tags })

describe('keepSame', () => {
  it('keeps the list when nothing changed', () => {
    const old = [entry('a'), entry('b', 'B', ['x'])]
    expect(keepSame(old, [entry('a'), entry('b', 'B', ['x'])])).toBe(old)
  })

  it('takes only what changed', () => {
    const old = [entry('a'), entry('b')]
    const next = keepSame(old, [entry('a'), entry('b', 'neu')])
    expect(next).not.toBe(old)
    expect(next[0]).toBe(old[0])
    expect(next[1]).toEqual(entry('b', 'neu'))
  })

  it('follows a new order, new entries and those gone', () => {
    const old = [entry('a'), entry('b'), entry('c')]
    expect(keepSame(old, [entry('b'), entry('a'), entry('c')]).map((e) => e.id)).toEqual(['b', 'a', 'c'])
    expect(keepSame(old, [entry('n'), entry('a'), entry('b'), entry('c')]).map((e) => e.id)).toEqual(['n', 'a', 'b', 'c'])
    expect(keepSame(old, [entry('a'), entry('b')]).map((e) => e.id)).toEqual(['a', 'b'])
    expect(keepSame(old, [])).toEqual([])
  })

  it('looks through reactive proxies and hands none into the list', () => {
    const list = ref([entry('a'), entry('b')])
    expect(keepSame(list.value, [entry('a'), entry('b')])).toBe(list.value)
    const next = keepSame(list.value, [entry('a'), entry('b', 'neu')])
    expect(next[0]).toBe(toRaw(list.value)[0])
  })
})

describe('keepSet', () => {
  it('keeps the set with the same entries', () => {
    const old = new Set(['a', 'b'])
    expect(keepSet(old, new Set(['b', 'a']))).toBe(old)
    expect(keepSet(old, new Set(['a', 'c']))).toEqual(new Set(['a', 'c']))
    expect(keepSet(old, new Set(['a']))).toEqual(new Set(['a']))
    expect(keepSet(undefined, new Set())).toEqual(new Set())
  })
})
