import { isShortcut, shortcutKeys, type CustomShortcut, type ShortcutId } from '@shared/shortcuts'
import type { ShortcutKey } from '@shared/browser'
import { useSettingsStore } from '@/stores/settings'

/**
 * The app's shortcuts with the user's own keys (Einstellungen › Tastenkürzel). Always those of this
 * device, also in what shows another one's chats: it is this keyboard.
 */
export function useShortcutKeys() {
  const store = useSettingsStore(null)
  const own = () => store.settings.shortcuts

  /** As the app writes them, `Strg+B`; '' while the shortcut is off. */
  const keysOf = (id: ShortcutId): string => shortcutKeys(id, own())
  return {
    keysOf,
    /** A tooltip with the keys behind it, without when there are none. */
    withKeys(text: string, id: ShortcutId): string {
      const keys = keysOf(id)
      return keys ? `${text} (${keys})` : text
    },
    /** Whether a key press is this one: for those the open chat handles itself. */
    pressed: (event: ShortcutKey, id: CustomShortcut): boolean => isShortcut(event, id, own()),
  }
}
