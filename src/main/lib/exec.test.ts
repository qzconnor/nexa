import { afterEach, describe, expect, it, vi } from 'vitest'
import { exec, execHere, setExecRunner, type ExecRunner } from './exec'

const node = (script: string) => ['-e', script]

describe('exec', () => {
  afterEach(() => setExecRunner(execHere))

  it('gives the output, and the exit code of a program that failed', async () => {
    expect(await exec(process.execPath, node('console.log("ä"); console.error("e")'))).toEqual({ error: null, stdout: 'ä\n', stderr: 'e\n' })
    const failed = await exec(process.execPath, node('console.log("half"); process.exitCode = 3'))
    expect(failed).toMatchObject({ error: { code: 3 }, stdout: 'half\n' })
    expect(failed.error?.syscall).toBeUndefined()
  })

  it('tells a program that is not there or took too long', async () => {
    expect((await exec('nexa-no-such-program', [])).error).toMatchObject({ code: 'ENOENT', syscall: expect.stringContaining('spawn') })
    expect((await exec(process.execPath, node('setTimeout(() => {}, 20000)'), { timeout: 300 })).error).toMatchObject({ killed: true })
    // `execFile` throws for these.
    expect((await exec('a\0b', [])).error).not.toBeNull()
  })

  it('passes the input on, also to a program that does not read it', async () => {
    expect((await exec(process.execPath, node('process.stdin.pipe(process.stdout)'), { input: 'hallo' })).stdout).toBe('hallo')
    expect((await exec(process.execPath, node('process.exit(0)'), { input: 'x'.repeat(1_000_000) })).error).toBeNull()
  })

  it('gives bytes as a Buffer, also from another thread', async () => {
    const run = vi.fn<ExecRunner>(async () => ({ error: null, stdout: new Uint8Array([0xe4, 0x0a]), stderr: '' }))
    setExecRunner(run)
    const { stdout, stderr } = await exec('git', ['x'], { encoding: 'buffer' })
    expect(Buffer.isBuffer(stdout) && stdout.toString('latin1')).toBe('ä\n')
    expect(stderr).toHaveLength(0)
  })
})
