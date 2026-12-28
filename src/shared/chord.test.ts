import { describe, expect, it } from 'vitest'
import type { ShortcutKey } from './browser'
import { chordLabel, chordOf, chordProblem } from './chord'

const key = (key: string, mods: Partial<ShortcutKey> = {}, code = ''): ShortcutKey => ({ type: 'keydown', key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods })

describe('chordOf', () => {
  it('names a combination the same way however it was typed', () => {
    expect(chordOf(key('t', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+T')
    expect(chordOf(key('T', { metaKey: true, shiftKey: true }))).toBe('Ctrl+Shift+T')
    expect(chordOf(key('ö', { ctrlKey: true }))).toBe('Ctrl+Ö')
    expect(chordOf(key('!', { ctrlKey: true, shiftKey: true }, 'Digit1'))).toBe('Ctrl+Shift+1')
    expect(chordOf(key(' ', { altKey: true }))).toBe('Alt+Space')
    expect(chordOf(key('F6'))).toBe('F6')
    expect(chordOf(key('+', { ctrlKey: true }))).toBe('Ctrl++')
  })

  it('waits while only modifiers are pressed', () => {
    expect(chordOf(key('Control', { ctrlKey: true }))).toBeNull()
    expect(chordOf(key('Dead', { ctrlKey: true }))).toBeNull()
  })
})

describe('chordProblem', () => {
  it('takes free combinations', () => {
    for (const chord of ['Ctrl+K', 'Ctrl+Shift+T', 'Alt+ArrowUp', 'F6', 'Ctrl+Ö']) expect(chordProblem(chord), chord).toBeNull()
  })

  it('refuses plain keys, AltGr and what fields, terminal and browser need', () => {
    for (const chord of ['K', 'Shift+K', 'Ctrl+Alt+Q', 'Ctrl+C', 'Ctrl+3', 'Ctrl++', 'F3', 'Tab', 'quatsch', 'Ctrl+k']) expect(chordProblem(chord), chord).toBeTruthy()
  })
})

describe('chordLabel', () => {
  it('writes the keys in German', () => {
    expect(chordLabel('Ctrl+Shift+T')).toBe('Strg+Umschalt+T')
    expect(chordLabel('Alt+PageUp')).toBe('Alt+Bild↑')
    expect(chordLabel('Ctrl++')).toBe('Strg++')
  })
})
