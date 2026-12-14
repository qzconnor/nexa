import { spellWord, type SpellWordList, type SpellWords } from '@shared/spellcheck'
import { readJsonGuardedSync, writeJsonAtomic } from '../lib/json-file'

interface Saved {
  version: 1
  dictionary: string[]
  ignored: string[]
}

/** A list from the file or the window: words Nexa takes (`spellWord`), each once, sorted as in a dictionary. */
function wordList(value: unknown): string[] {
  const words = Array.isArray(value) ? value.map(spellWord).filter((w): w is string => !!w) : []
  return [...new Set(words)].sort((a, b) => a.localeCompare(b, 'de'))
}

/**
 * The user's own words (`spellcheck.json`): the dictionary and the ignored ones. A word is on one of
 * the lists at most; put on the other, it moves. Without a file yet, the words come over that were
 * added to Chromium's dictionary before Nexa checked itself (`takeOver`).
 */
export class SpellWordStore {
  private words: SpellWords
  /** No file yet: Chromium's words may come over. */
  private fresh: boolean
  /** The last write, for `flushed`. */
  private writing: Promise<void> = Promise.resolve()

  /** `file`: where they are kept (null: only for this run, in tests). */
  constructor(private readonly file: string | null) {
    const saved = file ? readJsonGuardedSync<Partial<Saved>>(file) : null
    this.fresh = !saved
    this.words = saved ? { dictionary: wordList(saved.dictionary), ignored: wordList(saved.ignored) } : { dictionary: [], ignored: [] }
  }

  /** Takes over the words of Chromium's dictionary, once: only while there is no file yet. True when any came. */
  async takeOver(source: () => Promise<readonly string[]>): Promise<boolean> {
    if (!this.fresh) return false
    this.fresh = false
    const words = wordList([...(await source()), ...this.words.dictionary])
    const added = words.filter((w) => !this.words.dictionary.includes(w) && !this.words.ignored.includes(w))
    if (!added.length) return false
    this.words = { ...this.words, dictionary: wordList([...this.words.dictionary, ...added]) }
    this.save()
    return true
  }

  get(): SpellWords {
    return { dictionary: [...this.words.dictionary], ignored: [...this.words.ignored] }
  }

  /** Puts a word on a list (off the other one); false when it was there already or isn't a word. */
  add(value: unknown, list: SpellWordList): boolean {
    const word = spellWord(value)
    if (!word || this.words[list].includes(word)) return false
    this.fresh = false
    const other: SpellWordList = list === 'dictionary' ? 'ignored' : 'dictionary'
    this.words = {
      ...this.words,
      [list]: wordList([...this.words[list], word]),
      [other]: this.words[other].filter((w) => w !== word),
    } as SpellWords
    this.save()
    return true
  }

  /** Takes a word off a list; false when it wasn't on it. */
  remove(value: unknown, list: SpellWordList): boolean {
    const word = typeof value === 'string' ? value : ''
    if (!this.words[list].includes(word)) return false
    this.words = { ...this.words, [list]: this.words[list].filter((w) => w !== word) } as SpellWords
    this.save()
    return true
  }

  /** Settles once the last change is on the disk (or failed to get there). */
  flushed(): Promise<void> {
    return this.writing
  }

  private save(): void {
    if (!this.file) return
    const data: Saved = { version: 1, ...this.words }
    this.writing = writeJsonAtomic(this.file, data, { guarded: true }).catch((error) => console.warn('[spellcheck] words could not be saved', error))
  }
}
