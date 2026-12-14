/**
 * Spell checking in Nexa's text fields (Einstellungen › Chat › Eingabe): Nexa's own, Hunspell as
 * WebAssembly with the dictionaries Nexa brings (main/spellcheck), the same on every system. Chromium
 * still draws the squiggles: it asks the window's preload which words are wrong
 * (`webFrame.setSpellCheckProvider`). The suggestions come in the app's own menu of a right click
 * (EditMenu.vue), ranked across the dictionaries. Words of one's own go in the dictionary (they are
 * suggested too) or on the list of ignored ones (never marked, never suggested).
 */

/** The languages Nexa has dictionaries for (npm `dictionary-de`, `dictionary-en`, `dictionary-en-gb`). */
export const SPELLCHECK_DICTIONARIES = ['de-DE', 'en-US', 'en-GB'] as const

/** A word suggested for a misspelled one, with the languages whose dictionaries suggested it. */
export interface SpellSuggestion {
  word: string
  languages: string[]
}

/** `dictionary`: counts as right and is suggested; `ignored`: only never marked. */
export type SpellWordList = 'dictionary' | 'ignored'

/** The user's own words. */
export interface SpellWords {
  dictionary: string[]
  ignored: string[]
}

/** What the windows' spellchecker goes by; `revision` goes up whenever a word's verdict may have changed. */
export interface SpellcheckState {
  enabled: boolean
  languages: string[]
  revision: number
}

/** A word Nexa takes for its lists: letters with marks, digits, apostrophes and hyphens inside, no spaces. */
export function spellWord(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const word = value.trim().normalize('NFC')
  return word.length > 0 && word.length <= 80 && /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'’.-]*$/u.test(word) ? word : null
}

/** Request/response channels (ipcRenderer.invoke ↔ ipcMain.handle). */
export const SpellcheckInvoke = {
  state: 'spellcheck:state',
  check: 'spellcheck:check',
  suggest: 'spellcheck:suggest',
  words: 'spellcheck:words',
  addWord: 'spellcheck:add-word',
  removeWord: 'spellcheck:remove-word',
} as const

/** Main → window. */
export const SpellcheckEvent = {
  changed: 'spellcheck:changed',
} as const

/** The window's side; checking itself runs in the preload, where Chromium asks for it. */
export interface SpellcheckApi {
  /** Suggestions for a misspelled word, best first; `context` is the text around it. */
  suggest(word: string, context: string): Promise<SpellSuggestion[]>
  words(): Promise<SpellWords>
  addWord(word: string, list: SpellWordList): Promise<void>
  removeWord(word: string, list: SpellWordList): Promise<void>
  onChanged(cb: (state: SpellcheckState) => void): () => void
}

/** A language code as the spellchecker names them (`de`, `de-DE`, `en-GB-oxendict`). */
const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/

export function isLanguageCode(value: unknown): value is string {
  return typeof value === 'string' && LANGUAGE_CODE.test(value)
}

/** At most this many languages: each one is a dictionary in memory, and every word is looked up in all. */
export const MAX_SPELLCHECK_LANGUAGES = 6

/**
 * The languages the spellchecker gets: the chosen ones, or with none chosen the system's and English
 * (prompts mix in English words: commit, branch, deploy). Each as one the spellchecker has
 * (`available`): exactly, else the same language of another region, else left out; it refuses codes it
 * doesn't have.
 */
export function spellcheckLanguages(chosen: readonly string[], system: readonly string[], available: readonly string[]): string[] {
  const wanted = chosen.length ? chosen : [system[0] ?? 'en-US', 'en-US']
  const out: string[] = []
  for (const code of wanted) {
    const match = matchLanguage(code, available)
    if (match && !out.includes(match)) out.push(match)
    if (out.length === MAX_SPELLCHECK_LANGUAGES) break
  }
  return out
}

function matchLanguage(code: string, available: readonly string[]): string | null {
  const find = (wanted: string) => available.find((a) => a.toLowerCase() === wanted.toLowerCase())
  const base = code.split('-')[0]!.toLowerCase()
  // `de-AT` → `de`; `de` → `de-DE`, `en` → `en-US`; else the first region there is (`pt` → `pt-BR` without `pt-PT`).
  return (
    find(code) ??
    find(base) ??
    find(`${base}-${base === 'en' ? 'US' : base.toUpperCase()}`) ??
    available.find((a) => a.toLowerCase().startsWith(`${base}-`)) ??
    null
  )
}

const names = new Intl.DisplayNames(['de'], { type: 'language' })

/** „Deutsch (Deutschland)“, „Englisch (Vereinigte Staaten)“; the code itself where there is no name. */
export function languageName(code: string): string {
  try {
    return names.of(code) ?? code
  } catch {
    return code
  }
}

/** „Deutsch, Englisch“: each by the language alone, with its region where the language is there twice (`en-GB`, `en-US`). */
export function shortLanguageNames(codes: readonly string[]): string[] {
  const base = (code: string) => code.split('-')[0]!
  return codes.map((code) => languageName(codes.filter((c) => base(c) === base(code)).length > 1 ? code : base(code)))
}
