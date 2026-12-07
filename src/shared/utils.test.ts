import { describe, expect, it } from 'vitest'
import { commandLine, unlessAborted } from './utils'

describe('unlessAborted', () => {
  it('gives the result when nothing aborts', async () => {
    const controller = new AbortController()
    await expect(unlessAborted(Promise.resolve(7), controller.signal, 'stopped')).resolves.toBe(7)
    await expect(unlessAborted(Promise.resolve(8), undefined, 'stopped')).resolves.toBe(8)
  })

  it('stops waiting for work that never ends once the signal aborts', async () => {
    const controller = new AbortController()
    const waiting = unlessAborted(new Promise<never>(() => undefined), controller.signal, 'stopped')
    controller.abort()
    await expect(waiting).rejects.toThrow('stopped')
  })

  it('does not wait at all with a signal that aborted before', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(unlessAborted(new Promise<never>(() => undefined), controller.signal, 'stopped')).rejects.toThrow('stopped')
  })

  it('passes the work’s own error on', async () => {
    const controller = new AbortController()
    await expect(unlessAborted(Promise.reject(new Error('broken')), controller.signal, 'stopped')).rejects.toThrow('broken')
  })
})

describe('commandLine', () => {
  it('joins the lines of a command, so a script after `node -e "` shows', () => {
    expect(commandLine('node -e "\n  const a = 1\r\n  console.log(a)\n"')).toBe('node -e " const a = 1 console.log(a) "')
  })

  it('keeps the spaces within a line and cuts a long one', () => {
    expect(commandLine('  echo "a  b"  ')).toBe('echo "a  b"')
    expect(commandLine(`echo ${'x'.repeat(50)}\nls`, 20)).toBe('echo xxxxxxxxxxxxxx…')
  })
})
