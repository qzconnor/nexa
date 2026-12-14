/**
 * Helpers of the menu of a right click into a text field (EditMenu.vue, shared/edit-menu.ts).
 */

import type { EditAction } from '@shared/edit-menu'
import type { SpellSuggestion } from '@shared/spellcheck'

/** The keys of what a text field does, as hints beside its entries: the field handles the keys itself. */
export function editShortcuts(mac: boolean): Record<EditAction, string> {
  return mac
    ? { undo: '⌘Z', redo: '⇧⌘Z', cut: '⌘X', copy: '⌘C', paste: '⌘V', selectAll: '⌘A' }
    : { undo: 'Strg+Z', redo: 'Strg+Y', cut: 'Strg+X', copy: 'Strg+C', paste: 'Strg+V', selectAll: 'Strg+A' }
}

/**
 * Beside each suggestion the languages it is a word of („DE“, „DE · EN“), when the suggestions come
 * from more than one; all empty when they don't, as the language then tells nothing.
 */
export function suggestionTags(suggestions: readonly SpellSuggestion[]): string[] {
  const tags = suggestions.map((suggestion) => [...new Set(suggestion.languages.map((code) => code.split('-')[0]!.toUpperCase()))].join(' · '))
  return new Set(tags).size > 1 ? tags : tags.map(() => '')
}

/** Where `word` stands around the cursor at `at`: for a field whose selection is no longer the word. */
export function wordAround(value: string, at: number, word: string): [number, number] | null {
  if (!word) return null
  for (let index = value.indexOf(word); index >= 0 && index <= at; index = value.indexOf(word, index + 1)) {
    if (at <= index + word.length) return [index, index + word.length]
  }
  return null
}

/** The text around a word, from which its suggestions learn the language: a few sentences either side do. */
export function textAround(value: string, start: number, end: number, reach = 1000): string {
  return value.slice(Math.max(0, start - reach), end + reach)
}
