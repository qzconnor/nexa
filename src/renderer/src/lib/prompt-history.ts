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
    if (item.kind !== 'user' || !isOwnPrompt(item)) return
    const text = item.text.trim()
    if (!text || seen.has(text)) return
    seen.add(text)
    out.push(text)
  }
  for (let i = queued.length - 1; i >= 0 && out.length < HISTORY_MAX; i--) take(queued[i])
  for (let i = items.length - 1; i >= 0 && out.length < HISTORY_MAX; i--) take(items[i])
  return out
}

/** Written by the user, not sent by Nexa (a handoff, going on after `!`), another chat's agent or for a subagent. */
export function isOwnPrompt(item: UserItem): boolean {
  return !item.handoff && !item.afterShell && !item.from && !item.parentId
}

/**
 * The field once prompts that waited for the agent came back into it (↑, as in Claude Code): their
 * texts oldest first, ahead of what was written, and their pictures ahead of those attached.
 * `caret`: the end of what came back, where the changing starts.
 */
export function withRecalled(
  draft: { text: string; images: readonly string[] },
  recalled: readonly UserItem[],
): { text: string; images: string[]; caret: number } {
  const back = recalled
    .map((u) => u.text.trim())
    .filter(Boolean)
    .join('\n\n')
  const rest = draft.text.trim() ? draft.text : ''
  const images = [...recalled.flatMap((u) => u.images ?? []), ...draft.images]
  return { text: back && rest ? `${back}\n\n${rest}` : back || rest, images: [...new Set(images)], caret: back.length }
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
