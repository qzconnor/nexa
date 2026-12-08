/** Helpers of the menus on a right-click into the chat: on a message (MessageMenu), on a step (ToolMenu). */

import type { FoundPath } from './text-paths'

/** A path such a menu offers (PathMenuItems). */
export interface ShownPath extends FoundPath {
  /** What is there; null where it couldn't be checked (a chat of another device) or is `gone`: only to copy. */
  kind: 'file' | 'dir' | null
  /** Checked and not there (any more): a `certain` path, such as a temp file deleted since. */
  gone: boolean
  /** For one that is gone, the nearest folder above it that is there. */
  nearest: string | null
  name: string
  /** Where it lies: relative in the chat's folder, under `~` in the home folder, else in full. */
  where: string
  /** Within the chat's folder: relative to it, to copy that way too. */
  relative: string | null
}

const integer = new Intl.NumberFormat('de')

/**
 * Text as a markdown quote for the composer: every line behind „> “, an empty line after it for the
 * words about it. Empty lines stay in the quote, so that it doesn't break into two.
 */
export function quoteMarkdown(text: string): string {
  const lines = text.trim().replace(/\r\n?/g, '\n').split('\n')
  return `${lines.map((line) => (line.trim() ? `> ${line}` : '>')).join('\n')}\n\n`
}

/** „1 Wort“, „1.234 Wörter“. */
export function wordsLabel(text: string): string {
  const trimmed = text.trim()
  const count = trimmed ? trimmed.split(/\s+/).length : 0
  return count === 1 ? '1 Wort' : `${integer.format(count)} Wörter`
}

/** A link worth copying from a message: to the web or an address, not one into the project's files. */
export function copyableLink(href: string | null | undefined): string | null {
  return href && /^(https?:|mailto:)/i.test(href) ? href : null
}

/**
 * What the right-click found: the text selected in the element it opened on (the whole selection, as
 * a copy would take it) and a link under the mouse. Read on the click itself, before the menu takes
 * the focus.
 */
export function readRightClick(event: MouseEvent): { selection: string; link: string | null } {
  const element = event.currentTarget as Element
  const selected = window.getSelection()
  const range = selected && !selected.isCollapsed && selected.rangeCount ? selected.getRangeAt(0) : null
  return {
    selection: range?.intersectsNode(element) ? selected!.toString().trim() : '',
    link: copyableLink((event.target as Element | null)?.closest?.('a[href]')?.getAttribute('href')),
  }
}

/** The strings in a tool's input, however deep, for the paths in them; as many as are worth it. */
export function stringsIn(value: unknown, max = 200): string[] {
  const out: string[] = []
  const walk = (v: unknown, depth: number): void => {
    if (out.length >= max || depth > 6) return
    if (typeof v === 'string') out.push(v)
    else if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1))
    else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, depth + 1))
  }
  walk(value, 0)
  return out
}
