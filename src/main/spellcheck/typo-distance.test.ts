import { describe, expect, it } from 'vitest'
import { layoutOf, typoDistance } from './typo-distance'

describe('typoDistance', () => {
  it('counts typos as Damerau–Levenshtein does, blind to case', () => {
    expect(typoDistance('Haus', 'Haus')).toBe(0)
    expect(typoDistance('haus', 'Haus')).toBe(0)
    expect(typoDistance('Wörtrbuch', 'Wörterbuch', 'de-DE')).toBe(1)
    expect(typoDistance('Ausschneidn', 'Ausschneiden', 'de-DE')).toBe(1)
  })

  it('makes a neighbouring key half a typo, on the keyboard of the language', () => {
    // z and t sit side by side on QWERTZ, y and t on QWERTY.
    expect(typoDistance('Kaztze', 'Katze', 'de-DE')).toBe(1)
    expect(typoDistance('Hsus', 'Haus', 'de-DE')).toBe(0.5)
    expect(typoDistance('Hqus', 'Haus', 'de-DE')).toBe(0.5)
    expect(typoDistance('Hpus', 'Haus', 'de-DE')).toBe(1)
    expect(typoDistance('tezt', 'test', 'de-DE')).toBe(1)
    expect(typoDistance('Zeit', 'Yeit', 'de-DE')).toBe(1)
    expect(typoDistance('Zeit', 'Teit', 'de-DE')).toBe(0.5)
    expect(typoDistance('yes', 'tes', 'en-US')).toBe(0.5)
    expect(typoDistance('yes', 'zes', 'en-US')).toBe(1)
  })

  it('counts an umlaut or ß written out as one typo', () => {
    expect(typoDistance('Muesli', 'Müsli', 'de-DE')).toBe(1)
    expect(typoDistance('Haustuer', 'Haustür', 'de-DE')).toBe(1)
    expect(typoDistance('Fussball', 'Fußball', 'de-DE')).toBe(1)
    expect(typoDistance('Muesli', 'Mosel', 'de-DE')).toBeGreaterThan(1)
  })

  it('makes two letters swapped half a typo, as a neighbouring key', () => {
    expect(typoDistance('Hasu', 'Haus')).toBe(0.5)
    expect(typoDistance('teh', 'the')).toBe(0.5)
    expect(typoDistance('recieve', 'receive')).toBe(0.5)
  })

  it('types German on QWERTZ and everything else on QWERTY', () => {
    expect(layoutOf('de-AT')).toBe('de')
    expect(layoutOf('en-GB')).toBe('en')
    expect(layoutOf('fr-FR')).toBe('en')
  })
})
