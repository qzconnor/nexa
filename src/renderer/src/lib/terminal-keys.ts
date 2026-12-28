import type { ShortcutKey } from '@shared/browser'
import { chordOf } from '@shared/chord'
import { CUSTOM_SHORTCUTS, matchAppShortcut, type ShortcutSettings } from '@shared/shortcuts'

/** What a key in the terminal does instead of going to the shell. */
export type TerminalKey = 'copy' | 'paste' | 'app' | null

/**
 * Keys the terminal doesn't send to the shell: the window's shortcuts (other chats, the quick open,
 * the scale, the terminal itself), copy with a selection (Ctrl+C, else it interrupts as in every
 * terminal) and paste (Ctrl+V; Ctrl+Shift+C and V as in Windows Terminal). Null: the shell gets it,
 * Ctrl+B too: it moves the cursor there and is tmux' prefix. Keys the user gave a shortcut themselves
 * (`own`) are always the app's.
 */
export function terminalKey(e: ShortcutKey, hasSelection: boolean, own?: ShortcutSettings): TerminalKey {
  if (e.type !== 'keydown') return null
  const chord = own && chordOf(e)
  if (chord && CUSTOM_SHORTCUTS.some((id) => own[id] === chord)) return 'app'
  if (e.altKey || !(e.ctrlKey || e.metaKey)) return null
  const key = e.key.toLowerCase()
  if (key === 'c' && (e.shiftKey || hasSelection)) return 'copy'
  if (key === 'v') return 'paste'
  const shortcut = matchAppShortcut(e, own)
  return shortcut && shortcut.action !== 'toggle-sidebar' ? 'app' : null
}
