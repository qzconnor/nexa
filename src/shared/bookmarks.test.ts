import { expect, it } from 'vitest'
import { cleanBookmarks } from './bookmarks'

it('keeps each message once, the oldest first, and nothing that is no bookmark', () => {
  const a = { itemId: 'a', kind: 'prompt', text: ' eins\n zwei ', ts: 2, more: true }
  expect(cleanBookmarks([a, { itemId: 'b', kind: 'x', text: 3, ts: 1 }, a, null, { itemId: '', ts: 1 }, { itemId: 'c' }])).toEqual([
    { itemId: 'b', kind: 'answer', text: '', ts: 1 },
    { itemId: 'a', kind: 'prompt', text: 'eins zwei', ts: 2 },
  ])
})
