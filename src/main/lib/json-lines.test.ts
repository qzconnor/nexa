import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eachJsonLine } from './json-lines'

let dir: string
let file: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nexa-lines-'))
  file = join(dir, 'a.jsonl')
})
afterEach(() => rm(dir, { recursive: true, force: true }))

async function read(content: string, skip: string[] = [], chunk?: number): Promise<{ values: unknown[]; lines: number }> {
  await writeFile(file, content)
  const values: unknown[] = []
  const lines = await eachJsonLine(file, (value) => values.push(value), skip, chunk)
  return { values, lines }
}

describe('eachJsonLine', () => {
  it('gives the same lines whatever size the pieces have, umlauts cut in two included', async () => {
    const entries = [{ id: 'ä€😀' }, { id: 'b', text: 'Größe\n'.repeat(20) }, { id: 'c' }, { id: 'ü'.repeat(50) }]
    const text = `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`
    for (const chunk of [1, 2, 3, 7, 64, 100_000]) expect(await read(text, [], chunk)).toEqual({ values: entries, lines: 4 })
  })

  it('takes a last line without its newline, Windows line ends and empty lines', async () => {
    expect(await read('{"a":1}\r\n\r\n\n{"a":2}')).toEqual({ values: [{ a: 1 }, { a: 2 }], lines: 2 })
    expect(await read('')).toEqual({ values: [], lines: 0 })
  })

  it('leaves out lines that were cut off, and counts them', async () => {
    expect(await read('{"a":1}\n{"a":\n{"a":3}\n{"a')).toEqual({ values: [{ a: 1 }, { a: 3 }], lines: 4 })
  })

  it('skips lines by their beginning, also those cut by a piece', async () => {
    for (const chunk of [3, 1000]) {
      expect(await read('{"type":"x","v":1}\n{"type":"y"}\n{"t":1}\n{"type":"x"}', ['{"type":"x'], chunk)).toEqual({ values: [{ type: 'y' }, { t: 1 }], lines: 2 })
    }
  })

  it('throws for a file that is not there', async () => {
    await expect(eachJsonLine(join(dir, 'none.jsonl'), () => undefined)).rejects.toThrow()
  })
})
