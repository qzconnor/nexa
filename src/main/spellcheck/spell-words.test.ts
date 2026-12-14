import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SpellWordStore } from './spell-words'

const dirs: string[] = []
function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexa-spell-'))
  dirs.push(dir)
  return join(dir, 'spellcheck.json')
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('SpellWordStore', () => {
  it('keeps each word once, sorted, on one list at most', () => {
    const store = new SpellWordStore(null)
    expect(store.add('Nexa', 'dictionary')).toBe(true)
    expect(store.add('Claude', 'dictionary')).toBe(true)
    expect(store.add('Nexa', 'dictionary')).toBe(false)
    expect(store.get()).toEqual({ dictionary: ['Claude', 'Nexa'], ignored: [] })
    expect(store.add('Nexa', 'ignored')).toBe(true)
    expect(store.get()).toEqual({ dictionary: ['Claude'], ignored: ['Nexa'] })
    expect(store.remove('Nexa', 'ignored')).toBe(true)
    expect(store.remove('Nexa', 'ignored')).toBe(false)
    expect(store.get()).toEqual({ dictionary: ['Claude'], ignored: [] })
  })

  it("takes no sentences, empty strings or what isn't text", () => {
    const store = new SpellWordStore(null)
    for (const value of ['', '  ', 'zwei Wörter', 42, null, '-dash', 'x'.repeat(81)]) expect(store.add(value, 'dictionary')).toBe(false)
    expect(store.add(' Straße ', 'dictionary')).toBe(true)
    expect(store.add("don't", 'ignored')).toBe(true)
    expect(store.get()).toEqual({ dictionary: ['Straße'], ignored: ["don't"] })
  })

  it('keeps the words in its file', async () => {
    const file = tempFile()
    const store = new SpellWordStore(file)
    store.add('Nexa', 'dictionary')
    store.add('Klaudio', 'ignored')
    await store.flushed()
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, dictionary: ['Nexa'], ignored: ['Klaudio'] })
    expect(new SpellWordStore(file).get()).toEqual({ dictionary: ['Nexa'], ignored: ['Klaudio'] })
  })

  it("takes over Chromium's words once, when there is no file yet", async () => {
    const file = tempFile()
    const first = new SpellWordStore(file)
    expect(await first.takeOver(async () => ['Nexa', 'kein Wort', 'Nexa'])).toBe(true)
    expect(first.get().dictionary).toEqual(['Nexa'])
    expect(await first.takeOver(async () => ['Anders'])).toBe(false)
    await first.flushed()
    const again = new SpellWordStore(file)
    expect(await again.takeOver(async () => ['Anders'])).toBe(false)
    expect(again.get().dictionary).toEqual(['Nexa'])
    writeFileSync(file, JSON.stringify({ version: 1, dictionary: [], ignored: [] }))
    const emptied = new SpellWordStore(file)
    expect(await emptied.takeOver(async () => ['Anders'])).toBe(false)
    expect(emptied.get().dictionary).toEqual([])
  })
})
