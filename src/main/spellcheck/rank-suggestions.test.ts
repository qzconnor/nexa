import { describe, expect, it } from 'vitest'
import { rankSuggestions } from './rank-suggestions'

const GERMAN = new Map([
  ['de-DE', 1],
  ['en-US', 0.9],
])
const ENGLISH = new Map([
  ['de-DE', 0.9],
  ['en-US', 1],
])

describe('rankSuggestions', () => {
  it("puts the closest word first, before the dictionary's own order", () => {
    const ranked = rankSuggestions('Wörtrbuch', [{ language: 'de-DE', suggestions: ['Wörtlich', 'Wörterbuch'] }], GERMAN)
    expect(ranked.map((s) => s.word)).toEqual(['Wörterbuch', 'Wörtlich'])
  })

  it('lets the language of the paragraph decide between equally close words', () => {
    const lists = [
      { language: 'de-DE', suggestions: ['Test'] },
      { language: 'en-US', suggestions: ['Tent'] },
    ]
    expect(rankSuggestions('Tezt', lists, GERMAN)[0]!.word).toBe('Test')
    expect(rankSuggestions('Tezt', lists, ENGLISH)[0]!.word).toBe('Tent')
  })

  it('keeps a word several dictionaries suggest once, with all of them', () => {
    const ranked = rankSuggestions(
      'Spellcheker',
      [
        { language: 'de-DE', suggestions: ['Spellchecker', 'Speichelleckern'] },
        { language: 'en-US', suggestions: ['Spellchecker', 'Spellcheck'] },
      ],
      GERMAN,
    )
    expect(ranked[0]).toEqual({ word: 'Spellchecker', languages: ['de-DE', 'en-US'] })
    expect(ranked.filter((s) => s.word === 'Spellchecker')).toHaveLength(1)
  })

  it('leaves out splits into single letters and the word itself, and gives at most `limit`', () => {
    const ranked = rankSuggestions('Hasu', [{ language: 'en-US', suggestions: ['Has u', 'Hasu', 'Haus', 'Hash', 'a lot', 'Hast', 'Hass', 'Hau', 'Hase'] }], ENGLISH, 4)
    expect(ranked.map((s) => s.word)).not.toContain('Has u')
    expect(ranked.map((s) => s.word)).not.toContain('Hasu')
    expect(ranked).toHaveLength(4)
  })

  it('leaves out guesses far from the typed word', () => {
    const ranked = rankSuggestions(
      'Wörtrbuch',
      [
        { language: 'de-DE', suggestions: ['Wörterbuch', 'Wörtlich'] },
        { language: 'en-US', suggestions: ['Bucharest'] },
      ],
      GERMAN,
    )
    expect(ranked.map((s) => s.word)).toEqual(['Wörterbuch', 'Wörtlich'])
  })

  it('counts a written-out umlaut as a single typo', () => {
    const ranked = rankSuggestions('Muesli', [{ language: 'de-DE', suggestions: ['Mosel', 'Müsli'] }], GERMAN)
    expect(ranked[0]!.word).toBe('Müsli')
  })
})
