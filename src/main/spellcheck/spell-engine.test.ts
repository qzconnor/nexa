import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHunspellFromStrings } from 'hunspell-wasm'
import { beforeAll, describe, expect, it } from 'vitest'
import type { SpellWords } from '@shared/spellcheck'
import { SpellEngine, type Dictionary } from './spell-engine'

function dictionary(language: string, pkg: string): Dictionary {
  const dir = join(process.cwd(), 'node_modules', pkg)
  return { language, aff: readFileSync(join(dir, 'index.aff'), 'utf8'), dic: readFileSync(join(dir, 'index.dic'), 'utf8') }
}

const DICTIONARIES = [dictionary('de-DE', 'dictionary-de'), dictionary('en-US', 'dictionary-en')]
const NO_WORDS: SpellWords = { dictionary: [], ignored: [] }

async function engine(words = NO_WORDS): Promise<SpellEngine> {
  const e = new SpellEngine(createHunspellFromStrings)
  await e.load(DICTIONARIES, words)
  return e
}

describe('SpellEngine (Hunspell with the bundled dictionaries)', () => {
  let shared: SpellEngine
  beforeAll(async () => {
    shared = await engine()
  })

  it('knows German compounds and English words', () => {
    expect(shared.check(['Rechtschreibprüfung', 'Kontextmenü', 'Fußball', 'Verbrauchsanzeige', 'commit', 'branch', 'don’t', 'Haus'])).toEqual([])
    expect(shared.check(['Rechtschreibprüfng', 'Wörtrbuch', 'recieve', 'bdfbdfb'])).toEqual(['Rechtschreibprüfng', 'Wörtrbuch', 'recieve', 'bdfbdfb'])
  })

  it('suggests across both languages, the right word first', () => {
    expect(shared.suggest('Wörtrbuch', 'Such das bitte im Wörtrbuch')[0]).toEqual({ word: 'Wörterbuch', languages: ['de-DE'] })
    expect(shared.suggest('Kontexmenü')[0]!.word).toBe('Kontextmenü')
    // „Muesli“ is English, so right as it is.
    expect(shared.suggest('Muesli')).toEqual([])
    expect(shared.suggest('Haustuer')[0]!.word).toBe('Haustür')
    expect(shared.suggest('recieve', 'Did you recieve it?')[0]).toEqual({ word: 'receive', languages: ['en-US'] })
    expect(shared.suggest('bdfbdfb')).toEqual([])
    expect(shared.suggest('Haus')).toEqual([])
  })

  it('takes the words of the dictionary as right and suggests them; ignored ones only as right', async () => {
    const e = await engine({ dictionary: ['Nexa'], ignored: ['Klaudio'] })
    expect(e.check(['Nexa', 'Klaudio', 'klaudio', 'Nexb'])).toEqual(['Nexb'])
    expect(e.suggest('Nexb').map((s) => s.word)).toContain('Nexa')
    expect(e.suggest('Klaudia').map((s) => s.word)).not.toContain('Klaudio')
  })

  it('forgets a removed word without forbidding what the dictionaries know', async () => {
    const e = await engine({ dictionary: ['Nexa', 'Haus'], ignored: [] })
    await e.setWords({ dictionary: ['Haus'], ignored: [] })
    expect(e.check(['Nexa', 'Haus'])).toEqual(['Nexa'])
    await e.setWords({ dictionary: [], ignored: [] })
    expect(e.check(['Haus'])).toEqual([])
    await e.setWords({ dictionary: ['Nexo'], ignored: ['Nexa'] })
    expect(e.check(['Nexa', 'Nexo'])).toEqual([])
  })
})
