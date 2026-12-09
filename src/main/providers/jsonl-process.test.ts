import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { JsonlProcess } from './jsonl-process'

/** Node as the CLI, running `script`. */
function node(script: string, events: string[]): { proc: JsonlProcess; ended: Promise<void> } {
  let done!: () => void
  const ended = new Promise<void>((resolve) => (done = resolve))
  const proc = new JsonlProcess(
    { file: process.execPath, args: ['-e', script], cwd: tmpdir(), env: process.env as Record<string, string> },
    {
      onMessage: (message) => events.push(JSON.stringify(message)),
      onExit: (code) => {
        events.push(`exit ${code}`)
        done()
      },
    },
  )
  return { proc, ended }
}

describe('JsonlProcess', () => {
  it('reports every line of a process before its end', async () => {
    const events: string[] = []
    const { proc, ended } = node('for (let i = 0; i < 2000; i++) console.log(JSON.stringify({ i })); process.exitCode = 3', events)
    await ended

    expect(events).toHaveLength(2001)
    expect(events.at(-2)).toBe('{"i":1999}')
    expect(events.at(-1)).toBe('exit 3')
    expect(proc.alive).toBe(false)
  })

  it('ends even when a process it started keeps the output open', async () => {
    const events: string[] = []
    const child = "require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'inherit' })"
    const { ended } = node(`${child}; console.log('{"last":true}'); setTimeout(() => process.exit(0), 100)`, events)
    const started = Date.now()
    await ended

    expect(events).toEqual(['{"last":true}', 'exit 0'])
    expect(Date.now() - started).toBeLessThan(3_000)
  }, 10_000)

  it('stops a process and resolves once its end is reported', async () => {
    const events: string[] = []
    const { proc } = node("process.stdin.on('data', () => {}); process.stdin.on('end', () => process.exit(0))", events)
    await proc.stop()

    expect(events).toEqual(['exit 0'])
    expect(() => proc.write({ x: 1 })).toThrow()
  })
})
