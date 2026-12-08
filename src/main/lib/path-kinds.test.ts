import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pathKinds } from './path-kinds'

describe('pathKinds', () => {
  let dir = ''
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nexa-path-kinds-'))
    await writeFile(join(dir, 'a.txt'), 'a')
  })
  afterAll(() => rm(dir, { recursive: true, force: true }))

  it('tells files from folders and misses', async () => {
    expect(await pathKinds([join(dir, 'a.txt'), dir, join(dir, 'missing.txt')])).toEqual(['file', 'dir', null])
  })

  it('leaves relative paths and what is no path unresolved', async () => {
    expect(await pathKinds(['a.txt', '', 42])).toEqual([null, null, null])
  })

  it('wants a list', async () => {
    await expect(pathKinds('C:/a')).rejects.toThrow()
  })
})
