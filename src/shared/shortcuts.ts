import { zoomKey, type ShortcutKey } from './browser'
import { chordLabel, chordOf, chordProblem } from './chord'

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
 * `matchDefault` below, the chat's own last (ChatView). With the user's own keys: `shortcutKeys`.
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
  team: { keys: 'Strg+Umschalt+H', label: 'Team des Chats ein- und ausblenden' },
  renameChat: { keys: 'F2', label: 'Chat umbenennen, in der Seitenleiste' },
  deleteChat: { keys: 'Entf', label: 'Chat löschen, in der Seitenleiste' },
} as const satisfies Record<string, ShortcutLabel>
export type ShortcutId = keyof typeof SHORTCUTS

// ── The user's own keys (Einstellungen › Tastenkürzel) ──

/**
 * The shortcuts one can give other keys, with those they have by default. The others are ranges (Strg+1–9,
 * the scale) or keys of a row in the sidebar.
 */
export const DEFAULT_CHORDS = {
  newChat: 'Ctrl+Shift+T',
  nextChat: 'Ctrl+Tab',
  previousChat: 'Ctrl+Shift+Tab',
  nextWaiting: 'Ctrl+Shift+J',
  chats: 'Ctrl+Shift+A',
  commands: 'Ctrl+Shift+P',
  settings: 'Ctrl+,',
  sidebar: 'Ctrl+B',
  terminal: 'Ctrl+Ö',
  files: 'Ctrl+Shift+E',
  find: 'Ctrl+F',
  team: 'Ctrl+Shift+H',
} as const satisfies Partial<Record<ShortcutId, string>>
export type CustomShortcut = keyof typeof DEFAULT_CHORDS
export const CUSTOM_SHORTCUTS = Object.keys(DEFAULT_CHORDS) as CustomShortcut[]

/** By shortcut: `''` its default keys, `'none'` switched off, else a combination (shared/chord.ts). */
export type ShortcutSettings = Record<CustomShortcut, string>
export const SHORTCUT_OFF = 'none'

export const isShortcutSetting = (value: unknown): boolean => value === '' || value === SHORTCUT_OFF || (typeof value === 'string' && chordProblem(value) === null)

export const isCustom = (id: string): id is CustomShortcut => id in DEFAULT_CHORDS

/** The combination a shortcut has now; null while it is off. */
export function chordFor(id: CustomShortcut, own: ShortcutSettings): string | null {
  return own[id] === SHORTCUT_OFF ? null : own[id] || DEFAULT_CHORDS[id]
}

/** The keys of a shortcut as the app shows them; '' while it is off. */
export function shortcutKeys(id: ShortcutId, own: ShortcutSettings): string {
  if (!isCustom(id) || !own[id]) return SHORTCUTS[id].keys
  const chord = chordFor(id, own)
  return chord ? chordLabel(chord) : ''
}

/** Whether a key press is this shortcut; for those the open chat handles itself (`find`, `files`, `team`). */
export function isShortcut(e: ShortcutKey, id: CustomShortcut, own: ShortcutSettings): boolean {
  return chordOf(e) === (chordFor(id, own) ?? undefined)
}

/** The other shortcut that has a combination already; null when it is free. */
export function chordOwner(chord: string, except: CustomShortcut, own: ShortcutSettings): CustomShortcut | null {
  return CUSTOM_SHORTCUTS.find((id) => id !== except && chordFor(id, own) === chord) ?? null
}

/** What the window's shortcuts do; the chat's own (`find`, `files`, `team`) are its matter. */
const ACTIONS: Partial<Record<CustomShortcut, AppShortcut>> = {
  newChat: { action: 'new-chat' },
  nextChat: { action: 'cycle-chat', step: 1 },
  previousChat: { action: 'cycle-chat', step: -1 },
  nextWaiting: { action: 'next-waiting' },
  chats: { action: 'palette', prefix: '' },
  commands: { action: 'palette', prefix: '>' },
  settings: { action: 'open-settings' },
  sidebar: { action: 'toggle-sidebar' },
  terminal: { action: 'toggle-terminal' },
}
const sameAction = (a: AppShortcut, b: AppShortcut) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The window's shortcut a key press is, with the user's own keys: those first, then the default ones,
 * as far as they weren't given other keys or switched off.
 */
export function matchAppShortcut(e: ShortcutKey, own?: ShortcutSettings): AppShortcut | null {
  if (e.type !== 'keydown') return null
  const chord = own ? chordOf(e) : null
  const ids = CUSTOM_SHORTCUTS.filter((id) => ACTIONS[id])
  const mine = own && chord ? ids.find((id) => own[id] === chord) : undefined
  if (mine) return ACTIONS[mine]!
  const found = matchDefault(e)
  if (!found || !own) return found
  const id = ids.find((i) => sameAction(ACTIONS[i]!, found))
  // Its keys were given away, or are another one's now (the chat's own search, say).
  if (id && own[id]) return null
  return chord && CUSTOM_SHORTCUTS.some((i) => own[i] === chord) ? null : found
}

/**
 * Like a browser's tabs: Ctrl+Tab and Ctrl+Shift+Tab go to the next and the previous chat, Ctrl+1–8
 * to that one, Ctrl+9 to the last; Ctrl+Shift+T opens a new chat (as in Windows Terminal and the
 * Claude Manager). Ctrl+, opens the settings, Ctrl+Shift+A and Ctrl+Shift+P the quick open (as in
 * VS Code). Ctrl+plus/minus/0 scale the window like a browser's zoom. Ctrl+Ö (German layouts) and
 * Ctrl+` show or hide the terminal, as VS Code does. Ctrl+Shift+J goes to the next chat that waits
 * for the user (as in the Claude Manager). Ctrl+B folds the sidebar, as in VS Code. Other plain Ctrl+letter combinations stay with the fields
 * (Ctrl+A, Ctrl+Z …).
 */
function matchDefault(e: ShortcutKey): AppShortcut | null {
  if (e.altKey) return null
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
