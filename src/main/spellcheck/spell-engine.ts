import type { SpellSuggestion, SpellWords } from '@shared/spellcheck'
import { languagePriors } from './language-prior'
import { rankSuggestions } from './rank-suggestions'

/** What the engine needs of a Hunspell instance (hunspell-wasm's `Hunspell`). */
export interface HunspellLike {
  testSpelling(word: string): boolean
  getSpellingSuggestions(word: string): string[]
  addWord(word: string): void
  dispose(): void
}

export type HunspellFactory = (affixes: string, dictionary: string) => HunspellLike | Promise<HunspellLike>

/** A language's Hunspell files, as text. */
export interface Dictionary {
  language: string
  aff: string
  dic: string
}

/** At most this much of the text around a word goes into finding its language. */
const CONTEXT_CHARS = 2000

/** Chromium hands over „don’t“ as typed; the dictionaries spell it with a straight apostrophe. */
function plain(word: string): string {
  return word.replace(/’/g, "'")
}

/**
 * Nexa's spellchecker: a word is right when one of the languages' dictionaries knows it, or it is
 * one of the user's own. Runs in the spellchecker's worker (spell-worker.ts); kept apart from
 * WebAssembly and threads so tests can drive it with Hunspell directly.
 */
export class SpellEngine {
  private checkers: { language: string; hunspell: HunspellLike }[] = []
  private dictionaries: Dictionary[] = []
  private own = new Set<string>()
  /** Lower case: an ignored word is ignored however it is written. */
  private ignored = new Set<string>()

  constructor(private readonly create: HunspellFactory) {}

  get languages(): string[] {
    return this.checkers.map((c) => c.language)
  }

  /** Loads the dictionaries anew, with the user's words in them. */
  async load(dictionaries: readonly Dictionary[], words: SpellWords): Promise<void> {
    const next: typeof this.checkers = []
    try {
      for (const d of dictionaries) next.push({ language: d.language, hunspell: await this.create(d.aff, d.dic) })
    } catch (error) {
      for (const c of next) c.hunspell.dispose()
      throw error
    }
    for (const c of this.checkers) c.hunspell.dispose()
    this.checkers = next
    this.dictionaries = [...dictionaries]
    this.own = new Set()
    this.addOwn(words.dictionary)
    this.ignored = new Set(words.ignored.map((w) => w.toLowerCase()))
  }

  /**
   * The user's words changed. New ones of the dictionary go into Hunspell (so they are suggested
   * too); a removed one can't come out again (Hunspell would forbid it, even a word it knew
   * itself), so then the dictionaries load anew.
   */
  async setWords(words: SpellWords): Promise<void> {
    const next = new Set(words.dictionary)
    if ([...this.own].some((w) => !next.has(w))) return this.load(this.dictionaries, words)
    this.addOwn(words.dictionary.filter((w) => !this.own.has(w)))
    this.ignored = new Set(words.ignored.map((w) => w.toLowerCase()))
  }

  private addOwn(words: readonly string[]): void {
    for (const word of words) {
      this.own.add(word)
      for (const c of this.checkers) c.hunspell.addWord(plain(word))
    }
  }

  isRight(word: string): boolean {
    if (!this.checkers.length || this.own.has(word) || this.ignored.has(word.toLowerCase())) return true
    const spelled = plain(word)
    return this.checkers.some((c) => c.hunspell.testSpelling(spelled))
  }

  /** The misspelled ones of `words`. */
  check(words: readonly string[]): string[] {
    return words.filter((w) => !this.isRight(w))
  }

  /** Suggestions for a misspelled word, ranked across the languages; `context` is the text around it. */
  suggest(word: string, context = ''): SpellSuggestion[] {
    if (this.isRight(word)) return []
    const spelled = plain(word)
    const lists = this.checkers.map((c) => ({ language: c.language, suggestions: c.hunspell.getSpellingSuggestions(spelled) }))
    return rankSuggestions(word, lists, languagePriors(context.slice(0, CONTEXT_CHARS), this.languages))
  }

  dispose(): void {
    for (const c of this.checkers) c.hunspell.dispose()
    this.checkers = []
  }
}
