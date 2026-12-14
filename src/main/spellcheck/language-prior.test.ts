import { describe, expect, it } from 'vitest'
import { languagePriors, OTHER_LANGUAGE } from './language-prior'

const LANGUAGES = ['de-DE', 'en-US']

describe('languagePriors', () => {
  it('weighs the language the little words are in', () => {
    expect(Object.fromEntries(languagePriors('Kannst du bitte den Branch mergen und das Deploy prüfen?', LANGUAGES))).toEqual({
      'de-DE': 1,
      'en-US': OTHER_LANGUAGE,
    })
    expect(Object.fromEntries(languagePriors('Please check the build and fix the failing test', LANGUAGES))).toEqual({
      'de-DE': OTHER_LANGUAGE,
      'en-US': 1,
    })
  })

  it('goes by the first language without little words, or with as many of each', () => {
    expect(languagePriors('Deploy Branch Commit', LANGUAGES).get('de-DE')).toBe(1)
    expect(languagePriors('', ['en-US', 'de-DE']).get('en-US')).toBe(1)
    expect(languagePriors('der the', LANGUAGES).get('de-DE')).toBe(1)
  })

  it("doesn't count words of both languages", () => {
    // „in“, „was“, „an“ are German as well as English.
    expect(languagePriors('was in an', ['en-US', 'de-DE']).get('en-US')).toBe(1)
  })

  it('weighs regions of the leading language alike and leaves languages without little words behind', () => {
    const priors = languagePriors('the build is green', ['de-DE', 'en-US', 'en-GB', 'fr-FR'])
    expect(Object.fromEntries(priors)).toEqual({ 'de-DE': OTHER_LANGUAGE, 'en-US': 1, 'en-GB': 1, 'fr-FR': OTHER_LANGUAGE })
  })
})
