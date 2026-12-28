import type { ShortcutKey } from './browser'

/**
 * A key combination as the settings keep it: `Ctrl+Shift+T`, `Alt+ArrowUp`, `F6`. Letters are capitals
 * and the modifiers always in this order, so two are the same when their texts are. Command counts as Ctrl.
 */

const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'Dead', 'Unidentified', 'Process'])
const NAMED = ['Tab', 'Space', 'Enter', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
const CHORD = new RegExp(`^(Ctrl\\+)?(Alt\\+)?(Shift\\+)?([^\\s\\p{Ll}]|F([1-9]|1\\d|2[0-4])|${NAMED.join('|')})$`, 'u')

/** The combination pressed; null while only modifiers are, or for a key without a name. */
export function chordOf(e: ShortcutKey): string | null {
  if (MODIFIERS.has(e.key)) return null
  // The number row with Shift types signs that differ by layout: the digit names the key.
  const digit = e.shiftKey ? /^Digit(\d)$/.exec(e.code)?.[1] : undefined
  const key = digit ?? (e.key === ' ' ? 'Space' : [...e.key].length === 1 ? e.key.toLocaleUpperCase('de') : e.key)
  const chord = `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${key}`
  return CHORD.test(chord) ? chord : null
}

/** What works in the text fields, the terminal and the browser, or can't be told apart from other shortcuts. */
const TAKEN: Record<string, string> = {
  ...Object.fromEntries(['A', 'C', 'V', 'X', 'Y', 'Z', 'Shift+C', 'Shift+V', 'Shift+Z'].map((key) => [`Ctrl+${key}`, 'Das gehört den Textfeldern und dem Terminal.'])),
  ...Object.fromEntries(['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((key) => [`Ctrl+${key}`, 'Das öffnet den Chat an dieser Stelle.'])),
  ...Object.fromEntries(['0', '+', '-', '=', 'Shift++', 'Shift+=', 'Shift+-'].map((key) => [`Ctrl+${key}`, 'Das ändert die Skalierung.'])),
  ...Object.fromEntries(['Ctrl+L', 'Ctrl+R', 'Ctrl+T', 'Ctrl+W', 'Ctrl+Shift+R', 'Ctrl+Shift+I', 'F5', 'Shift+F5', 'Ctrl+F5', 'F12'].map((key) => [key, 'Das gehört dem Browser neben dem Chat.'])),
  'Ctrl+M': 'Das ist die Spracheingabe.',
  'Ctrl+U': 'Das hängt Dateien an.',
  'Ctrl+Enter': 'Das sendet den Prompt.',
  F2: 'Das benennt Chats um.',
  F3: 'Das sucht im Chat weiter.',
  'Shift+F3': 'Das sucht im Chat zurück.',
  'Shift+F10': 'Das öffnet das Kontextmenü.',
  'Alt+F4': 'Das schließt das Fenster.',
}

/** Why a combination can't be a shortcut of the app; null when it can. */
export function chordProblem(chord: string): string | null {
  const parts = CHORD.exec(chord)
  if (!parts) return 'Diese Taste geht nicht.'
  const [, ctrl, alt] = parts
  // AltGr reports both: it types @, € and the like.
  if (ctrl && alt) return 'Strg und Alt zusammen sind AltGr und schreiben Zeichen.'
  if (!ctrl && !alt && !parts[5]) return 'Es braucht Strg, Alt oder eine F-Taste.'
  return TAKEN[chord] ?? null
}

const KEY_NAMES: Record<string, string> = {
  Space: 'Leertaste',
  Backspace: 'Rücktaste',
  Delete: 'Entf',
  Insert: 'Einfg',
  Home: 'Pos1',
  End: 'Ende',
  PageUp: 'Bild↑',
  PageDown: 'Bild↓',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
}

/** As the app writes it: „Strg+Umschalt+T“. */
export function chordLabel(chord: string): string {
  const parts = CHORD.exec(chord)
  if (!parts) return chord
  const [, ctrl, alt, shift, key] = parts
  return `${ctrl ? 'Strg+' : ''}${alt ? 'Alt+' : ''}${shift ? 'Umschalt+' : ''}${KEY_NAMES[key!] ?? key}`
}
