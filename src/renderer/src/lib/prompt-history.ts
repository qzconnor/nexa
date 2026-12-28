import type { ChatItem, UserItem } from '@shared/chat'
import { matchSpans } from '@shared/search'
import { isUserPrompt } from '@shared/team'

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
  return isUserPrompt(item) && !item.parentId
}

/**
 * The user's prompts the agent still knows, oldest first: those of the main thread below the last
 * `/clear`. Above it no CLI knows the chat any more, and the timeline keeps it folded.
 */
export function currentPrompts(items: readonly ChatItem[]): UserItem[] {
  const cleared = items.findLastIndex((i) => i.kind === 'notice' && !!i.cleared && !i.parentId)
  const out: UserItem[] = []
  for (let i = cleared + 1; i < items.length; i++) {
    const item = items[i]!
    if (item.kind === 'user' && isOwnPrompt(item) && (item.text.trim() || item.images?.length)) out.push(item)
  }
  return out
}

/** How many characters of a prompt a list shows at most; the list clamps the lines as well. */
export const PREVIEW_MAX = 140

/**
 * A prompt in one short line for a list: its whitespace folded, cut at a word near `max` with „…“. A
 * prompt of pictures alone is named by them. With search `terms` whose first match lies past the
 * start, the line begins a little before it, so the match is in sight.
 */
export function promptPreview(item: Pick<UserItem, 'text' | 'images'>, max = PREVIEW_MAX, terms: readonly string[] = []): string {
  const text = item.text.replace(/\s+/g, ' ').trim()
  if (!text) {
    const count = item.images?.length ?? 0
    return count > 1 ? `${count} Bilder` : 'Bild'
  }
  const hit = terms.length ? (matchSpans(text, [...terms])[0]?.[0] ?? 0) : 0
  let from = 0
  if (hit > max / 2 && text.length > max) {
    // From the word a third of the line before the match: some of what leads up to it shows.
    const lead = Math.max(0, hit - Math.round(max / 3))
    const space = text.indexOf(' ', lead)
    from = space >= 0 && space < hit ? space + 1 : lead
  }
  const rest = text.slice(from)
  const start = from ? '… ' : ''
  if (rest.length <= max) return start + rest
  const cut = rest.slice(0, max)
  // At a word, unless that loses too much (a long path or URL without spaces).
  const space = cut.lastIndexOf(' ')
  return `${start}${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()} …`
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
