import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHunspellFromStrings } from 'hunspell-wasm'
import { describe, expect, it, vi } from 'vitest'
import type { SpellcheckState } from '@shared/spellcheck'
import { SpellEngine, type Dictionary } from './spell-engine'
import type { SpellReply, SpellRequest, SpellRunner } from './spell-runner'
import { SpellcheckService } from './spellcheck-service'
import { SpellWordStore } from './spell-words'

const PACKAGES: Record<string, string> = { 'de-DE': 'dictionary-de', 'en-US': 'dictionary-en', 'en-GB': 'dictionary-en-gb' }

async function readDictionary(language: string): Promise<Dictionary | null> {
  const dir = join(process.cwd(), 'node_modules', PACKAGES[language]!)
  return { language, aff: readFileSync(join(dir, 'index.aff'), 'utf8'), dic: readFileSync(join(dir, 'index.dic'), 'utf8') }
}

/** The engine in the test's own thread, with what it was asked. */
class InlineRunner implements SpellRunner {
  readonly engine = new SpellEngine(createHunspellFromStrings)
  readonly ops: string[] = []
  onLost: (() => void) | null = null
  async run<R extends SpellRequest>(request: R): Promise<SpellReply<R>> {
    this.ops.push(request.op)
    switch (request.op) {
      case 'load':
        return (await this.engine.load(request.dictionaries, request.words)) as SpellReply<R>
      case 'words':
        return (await this.engine.setWords(request.words)) as SpellReply<R>
      case 'check':
        return this.engine.check(request.words) as SpellReply<R>
      case 'suggest':
        return this.engine.suggest(request.word, request.context) as SpellReply<R>
    }
    throw new Error('unknown')
  }
  dispose(): void {
    this.engine.dispose()
  }
}

function service(chat = { spellcheck: true, spellcheckLanguages: [] as string[] }) {
  const runner = new InlineRunner()
  const spellcheck = new SpellcheckService(runner, new SpellWordStore(null), readDictionary)
  const states: SpellcheckState[] = []
  spellcheck.on('changed', (s) => states.push(s))
  spellcheck.configure(chat, ['de-DE'])
  return { spellcheck, runner, states }
}

describe('SpellcheckService', () => {
  it("checks in the system's language and English unless others are chosen", () => {
    const { spellcheck } = service()
    expect(spellcheck.state()).toEqual({ enabled: true, languages: ['de-DE', 'en-US'], revision: 1 })
    spellcheck.configure({ spellcheck: true, spellcheckLanguages: ['en-GB', 'fr-FR'] }, ['de-DE'])
    expect(spellcheck.state().languages).toEqual(['en-GB'])
  })

  it('loads the dictionaries with the first words to check, and checks nothing while off', async () => {
    const { spellcheck, runner } = service()
    expect(runner.ops).toEqual([])
    expect(await spellcheck.check(['Haus', 'Huas', 'commit', 42])).toEqual(['Huas'])
    expect(runner.ops).toEqual(['load', 'check'])
    spellcheck.configure({ spellcheck: false, spellcheckLanguages: [] }, ['de-DE'])
    expect(spellcheck.state().enabled).toBe(false)
    expect(await spellcheck.check(['Huas'])).toEqual([])
    expect(await spellcheck.suggest('Huas', '')).toEqual([])
  })

  it('takes a word on a list at once and says that verdicts changed', async () => {
    const { spellcheck, states } = service()
    expect(await spellcheck.check(['Nexa'])).toEqual(['Nexa'])
    await spellcheck.addWord('Nexa', 'dictionary')
    expect(states.at(-1)!.revision).toBe(2)
    expect(await spellcheck.check(['Nexa'])).toEqual([])
    expect(spellcheck.words()).toEqual({ dictionary: ['Nexa'], ignored: [] })
    await spellcheck.removeWord('Nexa', 'dictionary')
    expect(await spellcheck.check(['Nexa'])).toEqual(['Nexa'])
    // Nothing changed, nothing to say.
    await spellcheck.removeWord('Nexa', 'dictionary')
    expect(states.at(-1)!.revision).toBe(3)
  })

  it('loads anew after the engine went away', async () => {
    const { spellcheck, runner } = service()
    await spellcheck.check(['Haus'])
    const load = vi.spyOn(runner.engine, 'load')
    runner.onLost!()
    expect(await spellcheck.check(['Huas'])).toEqual(['Huas'])
    expect(load).toHaveBeenCalledOnce()
  })

  it('suggests with the text around the word', async () => {
    const { spellcheck } = service()
    expect((await spellcheck.suggest('Wörtrbuch', 'Steht das im Wörtrbuch?'))[0]!.word).toBe('Wörterbuch')
  })
})
