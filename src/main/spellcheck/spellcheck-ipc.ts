import { SpellcheckEvent, SpellcheckInvoke, type SpellWordList } from '@shared/spellcheck'
import { handle } from '../ipc'
import { openAppWindows } from '../window/main-window'
import type { SpellcheckService } from './spellcheck-service'

function wordList(value: unknown): SpellWordList {
  if (value !== 'dictionary' && value !== 'ignored') throw new Error('Unbekannte Wortliste.')
  return value
}

/** The windows' side of the spellchecker: the preload checks, the menu suggests, the settings keep the words. */
export function registerSpellcheckIpc(spellcheck: SpellcheckService): void {
  handle(SpellcheckInvoke.state, () => spellcheck.state())
  handle(SpellcheckInvoke.check, (_e, words: unknown) => spellcheck.check(words))
  handle(SpellcheckInvoke.suggest, (_e, word: unknown, context: unknown) => spellcheck.suggest(word, context))
  handle(SpellcheckInvoke.words, () => spellcheck.words())
  handle(SpellcheckInvoke.addWord, (_e, word: unknown, list: unknown) => spellcheck.addWord(word, wordList(list)))
  handle(SpellcheckInvoke.removeWord, (_e, word: unknown, list: unknown) => spellcheck.removeWord(word, wordList(list)))
  // Only to this device's windows: the words are nobody else's business.
  spellcheck.on('changed', (state) => {
    for (const win of openAppWindows()) win.webContents.send(SpellcheckEvent.changed, state)
  })
}
