/**
 * How far a suggestion lies from what was typed, for ranking the suggestions of several dictionaries
 * together: Hunspell gives each list in its own order and without scores. A weighted Damerau–
 * Levenshtein distance (optimal string alignment), blind to case:
 * - a key's neighbour on the keyboard costs half a typo (QWERTZ for German, QWERTY else), and so
 *   do two letters typed the wrong way round: both are slips of the fingers, the most common typos;
 * - an umlaut or ß written out counts as one typo: „Muesli“ → „Müsli“ is 1, not 2.
 */

const LAYOUTS: Record<string, readonly string[]> = {
  de: ['1234567890ß', 'qwertzuiopü', 'asdfghjklöä', 'yxcvbnm'],
  en: ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'],
}

const neighbourCache = new Map<string, Map<string, Set<string>>>()

/** The keys around each key: beside it, and the two touching it in the rows above and below (rows sit staggered). */
function neighbours(layout: string): Map<string, Set<string>> {
  const cached = neighbourCache.get(layout)
  if (cached) return cached
  const rows = LAYOUTS[layout]!.map((row) => [...row])
  const map = new Map<string, Set<string>>()
  const link = (a: string | undefined, b: string | undefined) => {
    if (!a || !b) return
    if (!map.has(a)) map.set(a, new Set())
    if (!map.has(b)) map.set(b, new Set())
    map.get(a)!.add(b)
    map.get(b)!.add(a)
  }
  rows.forEach((row, r) => {
    row.forEach((key, i) => {
      link(key, row[i + 1])
      // A key of the row below sits between the two above it.
      link(key, rows[r + 1]?.[i - 1])
      link(key, rows[r + 1]?.[i])
    })
  })
  neighbourCache.set(layout, map)
  return map
}

/** The keyboard a language is typed on: German QWERTZ, everything else QWERTY. */
export function layoutOf(language: string): string {
  return language.split('-')[0]!.toLowerCase() === 'de' ? 'de' : 'en'
}

/** What a slip of the fingers costs against a typo of a letter that wasn't meant at all. */
const SLIP = 0.5

/** Damerau–Levenshtein (optimal string alignment) where a neighbouring key and two swapped letters cost `0.5`. */
function alignmentDistance(a: readonly string[], b: readonly string[], near: Map<string, Set<string>>): number {
  const rows = a.length + 1
  const cols = b.length + 1
  const d: number[][] = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const x = a[i - 1]!
      const y = b[j - 1]!
      const swap = x === y ? 0 : near.get(x)?.has(y) ? SLIP : 1
      let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + swap)
      if (i > 1 && j > 1 && x === b[j - 2] && a[i - 2] === y) best = Math.min(best, d[i - 2]![j - 2]! + SLIP)
      d[i]![j] = best
    }
  }
  return d[rows - 1]![cols - 1]!
}

const SPELLED_OUT: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }

function spelledOut(word: string): string {
  return word.replace(/[äöüß]/g, (c) => SPELLED_OUT[c]!)
}

/** Typos between what was typed and a suggestion, measured on the keyboard of `language`. */
export function typoDistance(typed: string, suggestion: string, language = 'en'): number {
  const near = neighbours(layoutOf(language))
  const a = typed.toLowerCase()
  const b = suggestion.toLowerCase()
  const plain = alignmentDistance([...a], [...b], near)
  const outA = spelledOut(a)
  const outB = spelledOut(b)
  if (outA === a && outB === b) return plain
  // Written out, „muesli“ and „müsli“ are the same word; the writing out itself is the one typo.
  return Math.min(plain, alignmentDistance([...outA], [...outB], near) + 1)
}
