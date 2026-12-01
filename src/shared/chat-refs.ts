import { foldText } from './search'

/**
 * `#Name` and `#"Name with spaces"` in a prompt name another chat in Nexa by its title, as `@` names a
 * file: the composer completes them, prompts show them marked, and the agent reaches the chat with the
 * chat tools by that name (chat-tools.ts resolves it like any other).
 */

/** Strips what people write around a name („Review“, "Review") and folds case and accents. */
export function nameKey(text: string): string {
  return foldText(text)
    .replace(/["'„“”‚‘’«»‹›`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The chats per folded title, the current and latest first: the first one of a name that isn't the
 * asking chat is the one `#Name` means. The composer marks by it and Nexa resolves the ids by it
 * (instructions.ts), so both mean the same chat.
 */
export function chatsByName<T extends { id: string; title: string; archived?: boolean; updatedAt: number }>(chats: readonly T[]): Map<string, T[]> {
  const ordered = [...chats].sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || b.updatedAt - a.updatedAt)
  const byName = new Map<string, T[]>()
  for (const chat of ordered) {
    const key = nameKey(chat.title)
    if (!key) continue
    const same = byName.get(key)
    if (same) same.push(chat)
    else byName.set(key, [chat])
  }
  return byName
}

/** How a chat's title is written after `#`: in quotes when it has spaces (which a title can't close). */
export function chatRefText(title: string): string {
  const name = title.replace(/"/g, '').replace(/\s+/g, ' ').trim()
  return /\s/.test(name) ? `#"${name}"` : `#${name}`
}

/** Punctuation that follows a name in a sentence („frag #Review, ob …“) and is no part of it. */
const TRAILING = /[.,;:!?)\]}'’”»]+$/

/**
 * The reference that starts at `at` (a `#` after a space or at the start), when `resolve` knows the
 * chat it names: where it ends and what it names. Without quotes the name ends at the next space, and
 * punctuation after it counts only where the name doesn't fit without.
 */
export function chatRefAt<T>(text: string, at: number, resolve: (name: string) => T | null): { end: number; target: T } | null {
  if (text[at] !== '#' || (at > 0 && !/\s/.test(text[at - 1]!))) return null
  const quoted = /^"([^"\n]+)"/.exec(text.slice(at + 1))
  if (quoted) {
    const target = resolve(quoted[1]!)
    return target === null ? null : { end: at + 1 + quoted[0].length, target }
  }
  const word = /^[^\s"#]+/.exec(text.slice(at + 1))?.[0]
  if (!word) return null
  for (const name of [word, word.replace(TRAILING, '')]) {
    const target = name ? resolve(name) : null
    if (target !== null) return { end: at + 1 + name.length, target }
  }
  return null
}

export interface ChatRefSpan<T> {
  start: number
  end: number
  target: T
}

/** Every reference in a text that names a chat `resolve` knows, in order. */
export function findChatRefs<T>(text: string, resolve: (name: string) => T | null): ChatRefSpan<T>[] {
  const spans: ChatRefSpan<T>[] = []
  for (let at = text.indexOf('#'); at !== -1; ) {
    const found = chatRefAt(text, at, resolve)
    if (found) spans.push({ start: at, end: found.end, target: found.target })
    at = text.indexOf('#', found ? found.end : at + 1)
  }
  return spans
}
