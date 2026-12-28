import type { ChatItem } from '@shared/chat'

/**
 * The error a run ended with, for the line under the chat, or null when the chat shows it already:
 * a CLI that fails a turn often exits with the same text on stderr (Claude Code's
 * „No conversation found …“), which would stand there twice.
 */
export function runErrorToShow(items: readonly ChatItem[], error: string | undefined): string | null {
  const text = error?.trim()
  if (!text) return null
  const same = (shown: string | undefined) => !!shown?.trim() && (shown.includes(text) || text.includes(shown.trim()))
  // Only what came after the last prompt: an older turn with the same error doesn't say this one.
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.kind === 'user') break
    if (item.kind === 'turn' && same(item.error)) return null
    if (item.kind === 'notice' && item.level === 'error' && (same(item.detail) || same(item.text))) return null
  }
  return text
}

/** How much of an error its card shows without unfolding it. */
const SUMMARY_CHARS = 240

/**
 * An error for its card: the line that says most (the first that names an error, else the first), and
 * all of it as details when there is more.
 */
export function runErrorParts(error: string): { summary: string; details: string | null } {
  // Colours meant for a terminal.
  const text = error.replace(/\u001b\[[0-9;]*m/g, '').trim()
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const line = lines.find((l) => /\b(error|fehler|failed|fatal|denied|invalid)\b/i.test(l)) ?? lines[0] ?? ''
  const cut = line.length > SUMMARY_CHARS
  return { summary: cut ? `${line.slice(0, SUMMARY_CHARS - 1).trimEnd()}…` : line, details: cut || lines.length > 1 ? text : null }
}
