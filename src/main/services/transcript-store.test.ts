import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TranscriptStore } from './transcript-store'

vi.mock('./provider-migration', () => ({
  migrateItem: (item: { id: string }) => {
    if (item.id === 'broken') throw new Error('broken item')
    return item
  },
}))

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nexa-transcript-'))
  await mkdir(join(dir, 'sessions'))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

const user = (id: string, text: string) => JSON.stringify({ kind: 'user', id, ts: 1, text })

describe('TranscriptStore.load', () => {
  it('keeps the last state of each item and leaves out lines that are cut off', async () => {
    await writeFile(join(dir, 'sessions', 'a.jsonl'), [user('1', 'old'), user('2', 'two'), user('1', 'new'), '{"kind":"us'].join('\n'))
    const items = await new TranscriptStore(dir).load('a')
    expect(items.map((i) => [i.id, (i as { text: string }).text])).toEqual([['1', 'new'], ['2', 'two']])
  })

  it('loses only the item that can not be read, not the chat', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await writeFile(join(dir, 'sessions', 'a.jsonl'), [user('1', 'one'), user('broken', 'x'), user('2', 'two')].join('\n'))
    const items = await new TranscriptStore(dir).load('a')
    expect(items.map((i) => i.id)).toEqual(['1', '2'])
  })
})
