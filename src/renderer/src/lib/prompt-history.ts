import type { ChatItem, UserItem } from '@shared/chat'

/** How far back the arrow keys go. */
export const HISTORY_MAX = 200

/**
 * The prompts the user wrote in a chat, newest first, each once: the ones still waiting for the CLI
 * (`queued`) before those in the chat. What Nexa (a handoff) or another chat's agent sent, and the
 * prompts of subagents, are not the user's.
 */
export function promptsOf(items: readonly ChatItem[], queued: readonly UserItem[] = []): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const take = (item: ChatItem): void => {
    if (item.kind !== 'user' || item.handoff || item.from || item.parentId) return
    const text = item.text.trim()
    if (!text || seen.has(text)) return
    seen.add(text)
    out.push(text)
  }
  for (let i = queued.length - 1; i >= 0 && out.length < HISTORY_MAX; i--) take(queued[i])
  for (let i = items.length - 1; i >= 0 && out.length < HISTORY_MAX; i--) take(items[i])
  return out
}

/** A walk through earlier prompts: taken when it starts, with what was written before it. */
export interface HistoryWalk {
  entries: readonly string[]
  /** -1: back at what was written. */
  index: number
  draft: string
}

/** One step older or newer: the text to show, or null at either end. */
export function stepHistory(walk: HistoryWalk, older: boolean): { index: number; text: string } | null {
  const index = walk.index + (older ? 1 : -1)
  if (index < -1 || index >= walk.entries.length) return null
  return { index, text: index === -1 ? walk.draft : walk.entries[index] }
}
