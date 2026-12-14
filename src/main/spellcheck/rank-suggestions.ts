import type { SpellSuggestion } from '@shared/spellcheck'
import { OTHER_LANGUAGE } from './language-prior'
import { typoDistance } from './typo-distance'

/** What one dictionary suggests for a word, in Hunspell's order (best first). */
export interface LanguageSuggestions {
  language: string
  suggestions: readonly string[]
}

/** How much the closeness to the typed word counts against Hunspell's own order. */
const CLOSENESS_WEIGHT = 0.85

/**
 * Below this closeness a suggestion is left out: Hunspell guesses by shared letters even for a word
 * far from any it knows („Wörtrbuch“ gets „Bucharest“ from English), which helps nobody.
 */
const MIN_CLOSENESS = 0.4

/** Single letters a split may have („a lot“, „I am“); „Has u“ or „b ranch“ help nobody. */
const SINGLE_LETTER_WORDS = new Set(['a', 'A', 'I'])

function usable(word: string, suggestion: string): boolean {
  if (suggestion === word || !suggestion.trim()) return false
  return suggestion.split(' ').every((part) => part.length > 1 || SINGLE_LETTER_WORDS.has(part))
}

/**
 * The suggestions of all dictionaries as one list. Each gets
 * `(closeness · 0.85 + order · 0.15) · weight of its language`, where closeness is
 * `1 − typos / length` (`typoDistance`), order its place in its own list (first: 1) and the weight
 * that of `languagePriors`. A word several dictionaries suggest keeps its best score and names all
 * of them. Ones far from the typed word don't come at all.
 */
export function rankSuggestions(
  word: string,
  lists: readonly LanguageSuggestions[],
  priors: ReadonlyMap<string, number>,
  limit = 5,
): SpellSuggestion[] {
  const best = new Map<string, { score: number; languages: string[]; seen: number }>()
  let seen = 0
  for (const { language, suggestions } of lists) {
    const prior = priors.get(language) ?? OTHER_LANGUAGE
    const usableOnes = suggestions.filter((s) => usable(word, s))
    usableOnes.forEach((suggestion, index) => {
      const length = Math.max([...word].length, [...suggestion].length, 1)
      const closeness = Math.max(0, 1 - typoDistance(word, suggestion, language) / length)
      if (closeness < MIN_CLOSENESS) return
      const order = 1 - index / usableOnes.length
      const score = (closeness * CLOSENESS_WEIGHT + order * (1 - CLOSENESS_WEIGHT)) * prior
      const known = best.get(suggestion)
      if (!known) best.set(suggestion, { score, languages: [language], seen: seen++ })
      else {
        if (!known.languages.includes(language)) known.languages.push(language)
        known.score = Math.max(known.score, score)
      }
    })
  }
  return [...best.entries()]
    .sort(([, a], [, b]) => b.score - a.score || a.seen - b.seen)
    .slice(0, limit)
    .map(([suggestion, { languages }]) => ({ word: suggestion, languages }))
}
