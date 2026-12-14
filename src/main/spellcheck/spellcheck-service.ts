import {
  SPELLCHECK_DICTIONARIES,
  spellcheckLanguages,
  type SpellcheckState,
  type SpellSuggestion,
  type SpellWordList,
  type SpellWords,
} from '@shared/spellcheck'
import type { AppSettings } from '@shared/types'
import { TypedEmitter } from '../lib/typed-emitter'
import type { Dictionary } from './spell-engine'
import type { SpellRunner } from './spell-runner'
import type { SpellWordStore } from './spell-words'

/** A window asks for the words of the text it checks; more than this at once is no text field. */
const MAX_WORDS = 2000
const MAX_WORD_LENGTH = 100
/** The text around a word that goes into finding its language. */
const MAX_CONTEXT = 4000

interface Events extends Record<string, unknown[]> {
  changed: [SpellcheckState]
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * Nexa's spellchecker for the app's windows: the languages from the settings, the user's own words
 * (`SpellWordStore`), the engine in its worker (`SpellRunner`). Every change that may turn a word's
 * verdict raises the revision and says so (`changed`), so the windows forget what they were told.
 */
export class SpellcheckService extends TypedEmitter<Events> {
  private enabled = false
  private languages: string[] = []
  private revision = 0
  /** The dictionaries of `languages` in the engine, or on their way there. */
  private loaded: Promise<void> | null = null

  constructor(
    private readonly runner: SpellRunner,
    private readonly store: SpellWordStore,
    private readonly readDictionary: (language: string) => Promise<Dictionary | null>,
  ) {
    super()
    runner.onLost = () => (this.loaded = null)
  }

  /** On or off and the languages, from the settings (Einstellungen › Chat › Eingabe). */
  configure(chat: Pick<AppSettings['chat'], 'spellcheck' | 'spellcheckLanguages'>, system: readonly string[]): void {
    const languages = spellcheckLanguages(chat.spellcheckLanguages, system, SPELLCHECK_DICTIONARIES)
    const otherLanguages = !sameList(languages, this.languages)
    if (chat.spellcheck === this.enabled && !otherLanguages) return
    this.enabled = chat.spellcheck
    this.languages = languages
    if (otherLanguages) this.loaded = null
    this.changed()
  }

  state(): SpellcheckState {
    return { enabled: this.enabled && this.languages.length > 0, languages: [...this.languages], revision: this.revision }
  }

  private load(): Promise<void> {
    const loading = (async () => {
      const dictionaries = (await Promise.all(this.languages.map((l) => this.readDictionary(l)))).filter((d): d is Dictionary => !!d)
      await this.runner.run({ op: 'load', dictionaries, words: this.store.get() })
    })()
    this.loaded = loading
    loading.catch((error) => {
      if (this.loaded === loading) this.loaded = null
      console.warn('[spellcheck] dictionaries not loaded', error)
    })
    return loading
  }

  /** The misspelled ones of the words a window checks (none while spell checking is off). */
  async check(value: unknown): Promise<string[]> {
    if (!Array.isArray(value)) throw new Error('Die Wörter fehlen.')
    const words = value.filter((w): w is string => typeof w === 'string' && w.length > 0 && w.length <= MAX_WORD_LENGTH).slice(0, MAX_WORDS)
    if (!this.state().enabled || !words.length) return []
    await (this.loaded ?? this.load())
    return this.runner.run({ op: 'check', words })
  }

  /** Suggestions for a misspelled word; `context` is the text around it, for its language. */
  async suggest(word: unknown, context: unknown): Promise<SpellSuggestion[]> {
    if (typeof word !== 'string' || !word || word.length > MAX_WORD_LENGTH || !this.state().enabled) return []
    await (this.loaded ?? this.load())
    return this.runner.run({ op: 'suggest', word, context: typeof context === 'string' ? context.slice(0, MAX_CONTEXT) : '' })
  }

  words(): SpellWords {
    return this.store.get()
  }

  async addWord(word: unknown, list: SpellWordList): Promise<void> {
    if (!this.store.add(word, list)) return
    await this.wordsChanged()
  }

  async removeWord(word: unknown, list: SpellWordList): Promise<void> {
    if (!this.store.remove(word, list)) return
    await this.wordsChanged()
  }

  /** The words of Chromium's dictionary, added before Nexa checked itself; once, on the first start without a file. */
  async takeOver(source: () => Promise<readonly string[]>): Promise<void> {
    try {
      if (await this.store.takeOver(source)) await this.wordsChanged()
    } catch (error) {
      console.warn("[spellcheck] Chromium's words not taken over", error)
    }
  }

  private async wordsChanged(): Promise<void> {
    // Dictionaries not loaded yet get the words when they load.
    if (this.loaded) {
      try {
        await this.loaded
        await this.runner.run({ op: 'words', words: this.store.get() })
      } catch (error) {
        console.warn('[spellcheck] words not taken over', error)
        this.loaded = null
      }
    }
    this.changed()
  }

  private changed(): void {
    this.revision++
    this.emit('changed', this.state())
  }

  dispose(): void {
    this.runner.dispose()
  }
}
