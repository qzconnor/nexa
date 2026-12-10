import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyMergeLog, mergeFolder, undoMerge } from './claude-merge'

let root: string
let source: string
let target: string

function put(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const read = (path: string) => readFileSync(path, 'utf8')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexa-merge-'))
  source = join(root, 'C--Projekte-alt')
  target = join(root, 'C--Projekte-neu')
  put(join(source, 'a.jsonl'), 'a')
  put(join(source, 'same.jsonl'), 'gleich')
  put(join(source, 'other.jsonl'), 'quelle')
  put(join(source, 'a', 'tool-results', 'r1.txt'), 'r1')
  put(join(source, 'memory', 'MEMORY.md'), '# Memory\n- [Alt](alt.md) — aus der Quelle\n- [Beide](beide.md) — in beiden\n')
  put(join(source, 'memory', 'alt.md'), 'alt')
  put(join(target, 'same.jsonl'), 'gleich')
  put(join(target, 'other.jsonl'), 'ziel')
  put(join(target, 'memory', 'MEMORY.md'), '# Memory\n- [Beide](beide.md) — in beiden')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('mergeFolder', () => {
  it('moves what the target lacks, never over a file there, and joins the memory indexes', async () => {
    const log = emptyMergeLog()
    await mergeFolder(source, target, log)
    expect(read(join(target, 'a.jsonl'))).toBe('a')
    expect(read(join(target, 'a', 'tool-results', 'r1.txt'))).toBe('r1')
    expect(read(join(target, 'memory', 'alt.md'))).toBe('alt')
    // The same file goes from the source; another content stays in both and is reported.
    expect(existsSync(join(source, 'same.jsonl'))).toBe(false)
    expect(read(join(target, 'other.jsonl'))).toBe('ziel')
    expect(read(join(source, 'other.jsonl'))).toBe('quelle')
    expect(log.conflicts).toEqual(['other.jsonl'])
    expect(read(join(target, 'memory', 'MEMORY.md'))).toBe('# Memory\n- [Beide](beide.md) — in beiden\n- [Alt](alt.md) — aus der Quelle\n')
    expect(existsSync(join(source, 'memory'))).toBe(false)
    expect(existsSync(source)).toBe(true)
  })

  it('takes a memory file the target has differently along under a name of its own, with its index line', async () => {
    put(join(source, 'memory', 'beide.md'), 'aus der Quelle')
    put(join(target, 'memory', 'beide.md'), 'aus dem Ziel')
    const log = emptyMergeLog()
    await mergeFolder(source, target, log, { label: 'FlowTech-WebSites' })
    expect(read(join(target, 'memory', 'beide.md'))).toBe('aus dem Ziel')
    expect(read(join(target, 'memory', 'beide-aus-FlowTech-WebSites.md'))).toBe('aus der Quelle')
    expect(log.renamed).toEqual([[join('memory', 'beide.md'), 'beide-aus-FlowTech-WebSites.md']])
    expect(log.conflicts).toEqual(['other.jsonl'])
    // Every memory has one line pointing at it.
    expect(read(join(target, 'memory', 'MEMORY.md'))).toBe(
      '# Memory\n- [Beide](beide.md) — in beiden\n- [Alt](alt.md) — aus der Quelle\n- [Beide](beide-aus-FlowTech-WebSites.md) — in beiden\n',
    )
    expect(existsSync(join(source, 'memory'))).toBe(false)

    await undoMerge(log)
    expect(read(join(source, 'memory', 'beide.md'))).toBe('aus der Quelle')
    expect(existsSync(join(target, 'memory', 'beide-aus-FlowTech-WebSites.md'))).toBe(false)
    expect(read(join(target, 'memory', 'MEMORY.md'))).toBe('# Memory\n- [Beide](beide.md) — in beiden')
  })

  it('writes the index relinked where the target has none', async () => {
    put(join(source, 'memory', 'beide.md'), 'aus der Quelle')
    const fresh = join(root, 'C--Projekte-frisch', 'memory')
    put(join(fresh, 'beide.md'), 'anders')
    const log = emptyMergeLog()
    await mergeFolder(join(source, 'memory'), fresh, log, { copy: true, label: 'alt' })
    expect(read(join(fresh, 'MEMORY.md'))).toBe('# Memory\n- [Alt](alt.md) — aus der Quelle\n- [Beide](beide-aus-alt.md) — in beiden\n')
    expect(read(join(source, 'memory', 'MEMORY.md'))).toContain('(beide.md)')
  })

  it('copies and leaves the source as it is', async () => {
    const log = emptyMergeLog()
    await mergeFolder(join(source, 'memory'), join(target, 'memory'), log, { copy: true })
    expect(read(join(target, 'memory', 'alt.md'))).toBe('alt')
    expect(read(join(source, 'memory', 'alt.md'))).toBe('alt')
    expect(read(join(source, 'memory', 'MEMORY.md'))).toContain('[Alt]')
    expect(read(join(target, 'memory', 'MEMORY.md'))).toContain('[Alt](alt.md)')
    expect(log.moved).toEqual([])
    expect(log.dropped).toEqual([])
  })

  it('makes a target that is missing', async () => {
    const log = emptyMergeLog()
    const fresh = join(root, 'C--Projekte-frisch', 'memory')
    await mergeFolder(join(source, 'memory'), fresh, log, { copy: true })
    expect(read(join(fresh, 'MEMORY.md'))).toContain('[Alt]')
    expect(log.madeDirs).toEqual([fresh])
  })

  it('puts everything back on undo', async () => {
    const before = { memory: read(join(target, 'memory', 'MEMORY.md')), index: read(join(source, 'memory', 'MEMORY.md')) }
    const log = emptyMergeLog()
    await mergeFolder(source, target, log)
    await undoMerge(log)
    expect(read(join(source, 'a.jsonl'))).toBe('a')
    expect(read(join(source, 'same.jsonl'))).toBe('gleich')
    expect(read(join(source, 'a', 'tool-results', 'r1.txt'))).toBe('r1')
    expect(read(join(source, 'memory', 'MEMORY.md'))).toBe(before.index)
    expect(read(join(target, 'memory', 'MEMORY.md'))).toBe(before.memory)
    expect(existsSync(join(target, 'a.jsonl'))).toBe(false)
    expect(existsSync(join(target, 'a'))).toBe(false)
    expect(existsSync(join(target, 'memory', 'alt.md'))).toBe(false)
  })
})
