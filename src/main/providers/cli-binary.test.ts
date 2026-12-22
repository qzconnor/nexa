import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CliBinary, cliEnv } from './cli-binary'

vi.mock('electron', () => ({ app: { isPackaged: false } }))

describe('cliEnv', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("switches Antigravity CLI's own updater off, whose console popped up as a window", () => {
    expect(cliEnv().AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true')
    vi.stubEnv('AGY_CLI_DISABLE_AUTO_UPDATE', '1')
    expect(cliEnv().AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true')
  })

  it('leaves out the variables of a parent Claude Code session and removes those asked for', () => {
    vi.stubEnv('CLAUDECODE', '1')
    vi.stubEnv('NEXA_TEST_LOGIN', 'x')
    const env = cliEnv({ EXTRA: 'y' }, ['nexa_test_login'])
    expect(env.CLAUDECODE).toBeUndefined()
    expect(env.NEXA_TEST_LOGIN).toBeUndefined()
    expect(env.EXTRA).toBe('y')
  })
})

describe('CliBinary.stamp', () => {
  const spec = { names: { win32: ['x.exe'], posix: ['x'] }, installDirs: () => [], notFound: 'nicht gefunden', label: 'X' }
  let dir = ''

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = ''
  })

  it('changes when an update replaces the CLI’s file, and is null without one', () => {
    dir = mkdtempSync(join(tmpdir(), 'nexa-stamp-'))
    const file = join(dir, 'cli.exe')
    writeFileSync(file, 'v1')
    utimesSync(file, new Date(1_000_000), new Date(1_000_000))
    const binary = new CliBinary(spec, () => file)
    const before = binary.stamp()
    expect(before).toContain(file)
    expect(binary.stamp()).toBe(before)
    writeFileSync(file, 'v2, larger')
    expect(binary.stamp()).not.toBe(before)
    rmSync(file)
    expect(binary.stamp()).toBeNull()
  })
})
