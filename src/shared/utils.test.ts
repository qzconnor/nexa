import { describe, expect, it } from 'vitest'
import { unlessAborted } from './utils'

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
