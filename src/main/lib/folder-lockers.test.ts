import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findFolderLockers } from './folder-lockers'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexa-lockers-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))

describe('findFolderLockers', () => {
  it.runIf(process.platform === 'win32')('names a process whose working directory lies in the folder', { timeout: 60_000 }, async () => {
    const deeper = join(root, 'sub', 'deeper')
    mkdirSync(deeper, { recursive: true })
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { cwd: deeper, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    try {
      await new Promise((resolve) => setTimeout(resolve, 500))
      const found = await findFolderLockers(root)
      expect(found).toContainEqual(expect.objectContaining({ pid: holder.pid, path: deeper }))
    } finally {
      holder.kill()
      await new Promise((resolve) => holder.once('exit', resolve))
    }
  })

  it.runIf(process.platform === 'win32')('names it by its working directory also where the scan of the folder stops short', { timeout: 60_000 }, async () => {
    const deep = join(root, 'a', 'b', 'c', 'd')
    mkdirSync(deep, { recursive: true })
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { cwd: deep, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    try {
      await new Promise((resolve) => setTimeout(resolve, 500))
      // Only the folder itself is asked about: the handle scan never gets down to `d`.
      const found = await findFolderLockers(root, 1)
      expect(found).toContainEqual(expect.objectContaining({ pid: holder.pid, path: deep }))
    } finally {
      holder.kill()
      await new Promise((resolve) => holder.once('exit', resolve))
    }
  })

  it.runIf(process.platform !== 'win32')('finds none elsewhere', async () => {
    expect(await findFolderLockers(root)).toEqual([])
  })
})
