/*
 * Bookmarks the user sets on messages of a chat. They are kept with the chat's meta, not with its items:
 * so all of them can be listed without loading a single chat.
 */

/** A message marked in a chat; `text` its start, for lists. */
export interface Bookmark {
  itemId: string
  kind: 'prompt' | 'answer'
  text: string
  /** When the message came. */
  ts: number
}

export const MAX_BOOKMARKS = 200
const MAX_TEXT = 300

/** The start of a message on one line. */
export const bookmarkText = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)

/** Only what a bookmark has, each message once, the oldest message first. */
export function cleanBookmarks(list: readonly unknown[]): Bookmark[] {
  const byItem = new Map<string, Bookmark>()
  for (const entry of list) {
    const { itemId, kind, text, ts } = (entry ?? {}) as Partial<Bookmark>
    if (typeof itemId !== 'string' || !itemId || itemId.length > 200 || typeof ts !== 'number' || !Number.isFinite(ts)) continue
    byItem.set(itemId, { itemId, kind: kind === 'prompt' ? 'prompt' : 'answer', text: typeof text === 'string' ? bookmarkText(text) : '', ts })
  }
  return [...byItem.values()].sort((a, b) => a.ts - b.ts).slice(-MAX_BOOKMARKS)
}
