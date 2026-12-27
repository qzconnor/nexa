import { ipcRenderer, webFrame } from 'electron'
import { SpellcheckEvent, SpellcheckInvoke, type SpellcheckState } from '@shared/spellcheck'
import type { ChannelInvoke } from '@shared/window-api'

/**
 * The window's side of Nexa's spellchecker (shared/spellcheck.ts): Chromium asks which words of a text
 * field are wrong while one types or clicks into it and draws the squiggles under them. The answers
 * come from the main process and are kept here until a word's verdict may change (a new revision:
 * other languages, a word added or ignored). Chromium asks again only when one types or clicks into
 * the field, so squiggles already drawn stay until then.
 */

/** Word → misspelled. */
const verdicts = new Map<string, boolean>()
/** Enough for long chats; past it the oldest go. */
const MAX_VERDICTS = 20_000

let state: SpellcheckState = { enabled: false, languages: [], revision: -1 }
let providerLanguage = ''

function remember(words: readonly string[], wrong: ReadonlySet<string>): void {
  for (const word of words) verdicts.set(word, wrong.has(word))
  for (const oldest of verdicts.keys()) {
    if (verdicts.size <= MAX_VERDICTS) break
    verdicts.delete(oldest)
  }
}

function spellCheck(words: string[], callback: (misspelt: string[]) => void): void {
  if (!state.enabled) return callback([])
  const open = words.filter((w) => !verdicts.has(w))
  if (!open.length) return callback(words.filter((w) => verdicts.get(w)))
  const revision = state.revision
  ipcRenderer.invoke(SpellcheckInvoke.check, open).then(
    (misspelt: string[]) => {
      const wrong = new Set(misspelt)
      // An answer from before a change still holds for this text, but isn't kept.
      if (revision === state.revision) remember(open, wrong)
      callback(words.filter((w) => wrong.has(w) || (!open.includes(w) && verdicts.get(w))))
    },
    () => callback([]),
  )
}

function apply(next: SpellcheckState): void {
  if (next.revision === state.revision) return
  state = next
  verdicts.clear()
  // Chromium splits the text into words by the rules of this language.
  const language = next.languages[0] ?? 'en-US'
  if (language === providerLanguage) return
  providerLanguage = language
  webFrame.setSpellCheckProvider(language, { spellCheck })
}

/** Starts the spellchecker of this window; the main window and every chat window have one. */
export function setUpSpellcheck(invoke: ChannelInvoke): void {
  ipcRenderer.on(SpellcheckEvent.changed, (_event, next: SpellcheckState) => apply(next))
  void invoke<SpellcheckState>(SpellcheckInvoke.state).then(apply, (error) => console.warn('[spellcheck] state not read', error))
}
