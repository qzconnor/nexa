import { zoomKey, type ShortcutKey } from './browser'

/**
 * The window's keyboard shortcuts. Those of the browser beside a chat are `matchBrowserShortcut`'s;
 * the search in the open chat (Ctrl+F, F3) and the file panel (Ctrl+Shift+E) are the chat's own.
 */
export type AppShortcut =
  | { action: 'open-settings' }
  /** The quick open with the chats (`''`) or the commands (`'>'`). */
  | { action: 'palette'; prefix: '' | '>' }
  | { action: 'new-chat' }
  /** The chat below (1) or above (-1) the open one in the sidebar. */
  | { action: 'cycle-chat'; step: 1 | -1 }
  /** The chat at that place in the sidebar, from 0; -1 the last one. */
  | { action: 'select-chat'; index: number }
  /** The window's scale one step larger (1) or smaller (-1), or back to 100 % (0). */
  | { action: 'zoom'; step: 1 | -1 | 0 }
  /** The user's terminal beside the open chat, shown or hidden. */
  | { action: 'toggle-terminal' }
  /** The sidebar wide or as a narrow strip. */
  | { action: 'toggle-sidebar' }
  /** The next chat that waits for the user (a question, a permission, a plan), as the inbox lists them. */
  | { action: 'next-waiting' }

/** A shortcut as the app shows it: its keys and what it does. */
export interface ShortcutLabel {
  keys: string
  label: string
}

/**
 * The shortcuts as tooltips, menus and the quick open name them, in the order its help lists them;
 * `matchAppShortcut` below, the chat's own last (ChatView). One place, so no label goes stale.
 */
export const SHORTCUTS = {
  newChat: { keys: 'Strg+Umschalt+T', label: 'Neuer Chat' },
  nextChat: { keys: 'Strg+Tab', label: 'Nächster Chat der Seitenleiste' },
  previousChat: { keys: 'Strg+Umschalt+Tab', label: 'Vorheriger Chat der Seitenleiste' },
  chatAt: { keys: 'Strg+1–9', label: 'Chat an dieser Stelle der Seitenleiste, 9 der letzte' },
  nextWaiting: { keys: 'Strg+Umschalt+J', label: 'Zum Chat, der auf dich wartet' },
  chats: { keys: 'Strg+Umschalt+A', label: 'Chats und Projekte suchen' },
  commands: { keys: 'Strg+Umschalt+P', label: 'Befehle anzeigen und ausführen' },
  settings: { keys: 'Strg+,', label: 'Einstellungen' },
  sidebar: { keys: 'Strg+B', label: 'Seitenleiste ein- und ausklappen' },
  terminal: { keys: 'Strg+Ö', label: 'Terminal ein- und ausblenden' },
  zoom: { keys: 'Strg+Plus / Minus / 0', label: 'Skalierung größer, kleiner, 100 %' },
  find: { keys: 'Strg+F', label: 'Im Chat suchen' },
  files: { keys: 'Strg+Umschalt+E', label: 'Dateien des Chats ein- und ausblenden' },
  renameChat: { keys: 'F2', label: 'Chat umbenennen, in der Seitenleiste' },
  deleteChat: { keys: 'Entf', label: 'Chat löschen, in der Seitenleiste' },
} as const satisfies Record<string, ShortcutLabel>

/**
 * Like a browser's tabs: Ctrl+Tab and Ctrl+Shift+Tab go to the next and the previous chat, Ctrl+1–8
 * to that one, Ctrl+9 to the last; Ctrl+Shift+T opens a new chat (as in Windows Terminal and the
 * Claude Manager). Ctrl+, opens the settings, Ctrl+Shift+A and Ctrl+Shift+P the quick open (as in
 * VS Code). Ctrl+plus/minus/0 scale the window like a browser's zoom. Ctrl+Ö (German layouts) and
 * Ctrl+` show or hide the terminal, as VS Code does. Ctrl+Shift+J goes to the next chat that waits
 * for the user (as in the Claude Manager). Ctrl+B folds the sidebar, as in VS Code. Other plain Ctrl+letter combinations stay with the fields
 * (Ctrl+A, Ctrl+Z …).
 */
export function matchAppShortcut(e: ShortcutKey): AppShortcut | null {
  if (e.type !== 'keydown' || e.altKey) return null
  if (!(e.ctrlKey || e.metaKey)) return null
  if (e.key === 'Tab') return { action: 'cycle-chat', step: e.shiftKey ? -1 : 1 }
  const zoom = zoomKey(e)
  if (zoom !== null) return { action: 'zoom', step: zoom }
  const key = e.key.toLowerCase()
  if (e.shiftKey) {
    if (key === 't') return { action: 'new-chat' }
    if (key === 'a') return { action: 'palette', prefix: '' }
    if (key === 'p') return { action: 'palette', prefix: '>' }
    if (key === 'j') return { action: 'next-waiting' }
    return null
  }
  const digit = chatDigit(e)
  if (digit) return { action: 'select-chat', index: digit === 9 ? -1 : digit - 1 }
  if (key === 'b') return { action: 'toggle-sidebar' }
  if (key === ',') return { action: 'open-settings' }
  if (key === 'ö' || key === '`' || e.code === 'Backquote') return { action: 'toggle-terminal' }
  return null
}

/**
 * The digit 1–9 of the key, also from the number row of layouts that type something else there
 * without Shift (e.g. "&" on AZERTY). The number pad counts only with Num Lock: without it its keys
 * are End, arrows and so on.
 */
function chatDigit(e: ShortcutKey): number | null {
  const digit = /^Digit([1-9])$/.exec(e.code)?.[1] ?? (/^[1-9]$/.test(e.key) ? e.key : null)
  return digit ? Number(digit) : null
}

/** The chat a step leads to among `order` from the open one; from none (the start page), the first or the last. */
export function cycleChat(order: readonly string[], current: string | null, step: 1 | -1): string | null {
  if (order.length === 0) return null
  const at = current ? order.indexOf(current) : -1
  if (at === -1) return step === 1 ? order[0]! : order[order.length - 1]!
  return order[(at + step + order.length) % order.length]!
}

/** The chat at a place among `order` (-1: the last one); null when there are fewer. */
export function chatAt(order: readonly string[], index: number): string | null {
  return (index === -1 ? order[order.length - 1] : order[index]) ?? null
}
