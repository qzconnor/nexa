import { describe, expect, it } from 'vitest'
import type { ChatItem } from '@shared/chat'
import { FIRST_PAGE, NEXT_PAGE, pageStart } from './message-pages'
import type { ChatBlock } from './tools'

function answer(id: number, length: number): ChatBlock {
  return { type: 'item', item: { kind: 'assistant', id: `a${id}`, ts: id, text: 'x'.repeat(length), parentId: null } as ChatItem }
}

describe('pageStart', () => {
  it('takes as many short blocks as the page has', () => {
    const blocks = Array.from({ length: 100 }, (_, i) => answer(i, 10))
    expect(pageStart(blocks, 100, NEXT_PAGE)).toBe(100 - NEXT_PAGE.blocks)
    expect(pageStart(blocks, 100, FIRST_PAGE)).toBe(100 - FIRST_PAGE.blocks)
  })

  it('takes fewer long ones, but always some', () => {
    const blocks = Array.from({ length: 100 }, (_, i) => answer(i, 2000))
    expect(pageStart(blocks, 100, NEXT_PAGE)).toBe(98)
    expect(pageStart(Array.from({ length: 9 }, (_, i) => answer(i, 90_000)), 9, NEXT_PAGE)).toBe(7)
  })

  it('ends at the first block', () => {
    const blocks = [answer(0, 90_000), answer(1, 10), answer(2, 10)]
    expect(pageStart(blocks, 1, NEXT_PAGE)).toBe(0)
    expect(pageStart(blocks, 0, NEXT_PAGE)).toBe(0)
    expect(pageStart([], 0, FIRST_PAGE)).toBe(0)
  })
})
