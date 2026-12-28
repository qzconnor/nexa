import { describe, expect, it } from 'vitest'
import type { ShortcutKey } from './browser'
import { chordProblem } from './chord'
import { defaultSettings } from './defaults'
import { chordOwner, CUSTOM_SHORTCUTS, DEFAULT_CHORDS, isShortcut, matchAppShortcut, SHORTCUT_OFF, shortcutKeys, SHORTCUTS, type ShortcutSettings } from './shortcuts'
import { chordLabel } from './chord'

const none = Object.fromEntries(CUSTOM_SHORTCUTS.map((id) => [id, ''])) as ShortcutSettings
const own = (change: Partial<ShortcutSettings>): ShortcutSettings => ({ ...none, ...change })
const ctrl = (key: string, mods: Partial<ShortcutKey> = {}, code = ''): ShortcutKey => ({ type: 'keydown', key, code, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, ...mods })

describe('the default keys', () => {
  it('are written as the app names them, and are free to take', () => {
    for (const id of CUSTOM_SHORTCUTS) {
      expect(chordLabel(DEFAULT_CHORDS[id]), id).toBe(SHORTCUTS[id].keys)
      expect(chordProblem(DEFAULT_CHORDS[id]), id).toBeNull()
    }
  })

  it('are what the settings start with', () => {
    expect(defaultSettings().shortcuts).toEqual(none)
  })
})

describe('the user’s own keys', () => {
  it('replace the default ones', () => {
    const mine = own({ sidebar: 'Ctrl+K' })
    expect(matchAppShortcut(ctrl('k'), mine)).toEqual({ action: 'toggle-sidebar' })
    expect(matchAppShortcut(ctrl('b'), mine)).toBeNull()
    expect(shortcutKeys('sidebar', mine)).toBe('Strg+K')
  })

  it('switch a shortcut off', () => {
    const mine = own({ terminal: SHORTCUT_OFF })
    expect(matchAppShortcut(ctrl('ö', {}, 'Semicolon'), mine)).toBeNull()
    expect(shortcutKeys('terminal', mine)).toBe('')
  })

  it('take the default keys of another one that was given other keys', () => {
    const mine = own({ sidebar: 'Ctrl+K', files: 'Ctrl+B' })
    expect(matchAppShortcut(ctrl('b'), mine)).toBeNull()
    expect(isShortcut(ctrl('b'), 'files', mine)).toBe(true)
    expect(isShortcut(ctrl('E', { shiftKey: true }), 'files', mine)).toBe(false)
  })

  it('leave everything else as it is', () => {
    const mine = own({ sidebar: 'F6' })
    expect(matchAppShortcut({ ...ctrl('F6'), ctrlKey: false }, mine)).toEqual({ action: 'toggle-sidebar' })
    expect(matchAppShortcut(ctrl('3', {}, 'Digit3'), mine)).toEqual({ action: 'select-chat', index: 2 })
    expect(matchAppShortcut(ctrl('ö', {}, 'Semicolon'), mine)).toEqual({ action: 'toggle-terminal' })
  })

  it('name the shortcut that has a combination', () => {
    expect(chordOwner('Ctrl+B', 'files', none)).toBe('sidebar')
    expect(chordOwner('Ctrl+B', 'sidebar', none)).toBeNull()
    expect(chordOwner('Ctrl+B', 'files', own({ sidebar: 'Ctrl+K' }))).toBeNull()
  })
})
