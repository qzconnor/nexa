import { describe, expect, it } from 'vitest'
import { editShortcuts, suggestionTags, textAround, wordAround } from './edit-menu'

describe('editShortcuts', () => {
  it('names the keys as the system does', () => {
    expect(editShortcuts(false).redo).toBe('Strg+Y')
    expect(editShortcuts(true).redo).toBe('⇧⌘Z')
  })
})

describe('suggestionTags', () => {
  it('tags nothing when all suggestions come from one language', () => {
    expect(suggestionTags([{ word: 'Haus', languages: ['de-DE'] }, { word: 'Maus', languages: ['de-DE'] }])).toEqual(['', ''])
  })

  it('counts English of two regions as one language', () => {
    expect(suggestionTags([{ word: 'colour', languages: ['en-GB'] }, { word: 'color', languages: ['en-US'] }])).toEqual(['', ''])
  })

  it('tags each with its languages when they differ', () => {
    expect(
      suggestionTags([
        { word: 'Hand', languages: ['de-DE', 'en-US', 'en-GB'] },
        { word: 'Haus', languages: ['de-DE'] },
      ]),
    ).toEqual(['DE · EN', 'DE'])
  })
})

describe('wordAround', () => {
  it('finds the word the cursor is in', () => {
    expect(wordAround('teh cat teh dog', 9, 'teh')).toEqual([8, 11])
    expect(wordAround('teh cat teh dog', 0, 'teh')).toEqual([0, 3])
  })

  it('finds nothing away from the word', () => {
    expect(wordAround('teh cat teh dog', 5, 'teh')).toBeNull()
    expect(wordAround('cat', 1, '')).toBeNull()
  })
})

describe('textAround', () => {
  it('takes the text either side up to its reach', () => {
    expect(textAround('abcdefghij', 4, 6, 2)).toBe('cdefgh')
    expect(textAround('abc', 1, 2, 5)).toBe('abc')
  })
})
