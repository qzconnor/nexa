import { describe, expect, it } from 'vitest'
import { followsAfterScroll, innerScrollTakesWheelUp, type ScrollSample, type WheelNode } from './useStickToBottom'

const at = (top: number, height: number, client = 500): ScrollSample => ({ top, height, distance: height - top - client })

describe('followsAfterScroll', () => {
  it('follows at the end', () => {
    expect(followsAfterScroll(false, at(1500, 2000), at(1000, 2000))).toBe(true)
  })

  it('keeps following when more came in between our scroll to the end and its event', () => {
    // Scrolled to the end of 2000, then a tool's card of 300 px came before the event.
    expect(followsAfterScroll(true, at(1500, 2300), at(1200, 1700))).toBe(true)
  })

  it('stops when the user moves up', () => {
    expect(followsAfterScroll(true, at(1200, 2000), at(1500, 2000))).toBe(false)
  })

  it('keeps following when content above shrinks and moves the view up', () => {
    expect(followsAfterScroll(true, at(1100, 1900), at(1300, 2000))).toBe(true)
  })

  it('stays stopped when the user scrolls down without reaching the end', () => {
    expect(followsAfterScroll(false, at(900, 2000), at(600, 2000))).toBe(false)
  })

  it('keeps its state on the first event', () => {
    expect(followsAfterScroll(true, at(0, 2000), null)).toBe(true)
    expect(followsAfterScroll(false, at(0, 2000), null)).toBe(false)
  })
})

describe('innerScrollTakesWheelUp', () => {
  type Node = WheelNode & { overflow: string }
  const node = (parent: Node | null, scroll: Partial<Node> = {}): Node => ({ parentElement: parent, scrollTop: 0, scrollHeight: 100, clientHeight: 100, overflow: 'visible', ...scroll })
  const overflow = (n: Node) => n.overflow
  const chat = node(null, { scrollTop: 5000, scrollHeight: 6000, clientHeight: 800, overflow: 'auto' })

  it('leaves the wheel to the chat over plain content', () => {
    const row = node(node(chat))
    expect(innerScrollTakesWheelUp(row, chat, overflow)).toBe(false)
  })

  it('gives it to a diff scrolled down inside the chat', () => {
    const diff = node(node(chat), { scrollTop: 120, scrollHeight: 900, clientHeight: 350, overflow: 'auto' })
    expect(innerScrollTakesWheelUp(node(node(diff)), chat, overflow)).toBe(true)
  })

  it('leaves it to the chat once the diff is at its top', () => {
    const diff = node(node(chat), { scrollTop: 0, scrollHeight: 900, clientHeight: 350, overflow: 'auto' })
    expect(innerScrollTakesWheelUp(node(diff), chat, overflow)).toBe(false)
  })

  it('ignores boxes that clip without scrolling', () => {
    const clipped = node(node(chat), { scrollTop: 40, scrollHeight: 900, clientHeight: 350, overflow: 'hidden' })
    expect(innerScrollTakesWheelUp(node(clipped), chat, overflow)).toBe(false)
  })
})
