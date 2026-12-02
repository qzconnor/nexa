import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ net: {}, protocol: {} }))

const { remoteImageData, setRemoteImages } = await import('./file-protocol')

describe('remoteImageData', () => {
  it('asks the device once and keeps the picture', async () => {
    const fetch = vi.fn(async () => ({ type: 'image/png', data: 'UE5H' }))
    setRemoteImages(fetch)
    expect(await remoteImageData('laptop', 'chat', 'C:\\bild.png')).toEqual({ type: 'image/png', data: 'UE5H' })
    expect(await remoteImageData('laptop', 'chat', 'C:\\bild.png')).toEqual({ type: 'image/png', data: 'UE5H' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('gives nothing the device refuses, fails at or sends as no picture', async () => {
    setRemoteImages(async () => null)
    expect(await remoteImageData('laptop', 'chat', 'C:\\a.png')).toBeNull()
    setRemoteImages(async () => {
      throw new Error('offline')
    })
    expect(await remoteImageData('laptop', 'chat', 'C:\\b.png')).toBeNull()
    setRemoteImages(async () => ({ type: 'text/html', data: 'PGI+' }))
    expect(await remoteImageData('laptop', 'chat', 'C:\\c.png')).toBeNull()
    setRemoteImages(null)
    expect(await remoteImageData('laptop', 'chat', 'C:\\d.png')).toBeNull()
  })
})
