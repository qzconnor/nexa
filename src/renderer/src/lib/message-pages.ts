import { toRaw } from 'vue'
import type { ChatBlock } from './tools'

/**
 * How much of a long chat MessageList renders at once. Counted in blocks and in how much is in them:
 * one long answer with code costs as much as a dozen short ones.
 */
export interface PageSize {
  blocks: number
  weight: number
}

/** On opening a chat: fills the view, the rest comes in the frames after it. */
export const FIRST_PAGE: PageSize = { blocks: 16, weight: 16_000 }
/** One step up, short enough for a frame or two on a slow PC. */
export const NEXT_PAGE: PageSize = { blocks: 8, weight: 6_000 }
/** The least a page has, however long its blocks are. */
const MIN_BLOCKS = 2

/** What a block costs to render, roughly: the characters of its text, or as much for its elements. */
export function blockWeight(block: ChatBlock): number {
  if (block.type === 'tools') return 300 + Math.min(block.tools.length, 10) * 200
  if (block.type === 'browser') return 1500
  if (block.type === 'thinking') return 500
  // Past Vue: a page isn't cut anew for every piece of text that streams in.
  const item = toRaw(block.item)
  return 500 + (item.kind === 'assistant' || item.kind === 'user' ? item.text.length : 0)
}

/** The first block of the page that ends before `end`. */
export function pageStart(blocks: readonly ChatBlock[], end: number, size: PageSize): number {
  let at = end
  let weight = 0
  while (at > 0 && end - at < size.blocks) {
    weight += blockWeight(blocks[at - 1]!)
    if (weight > size.weight && end - at >= MIN_BLOCKS) break
    at--
  }
  return at
}
