import { describe, expect, it } from 'vitest'
import { formatBitRate, formatByteRate, formatUptime, parseDeviceInfo } from './device-info'

describe('device info', () => {
  it('takes what fits, field by field', () => {
    const info = parseDeviceInfo({
      kind: 'laptop',
      os: 'Windows 11 Pro',
      version: '1.2.3',
      cpu: { model: 'Ryzen', cores: 16, load: 0.25 },
      memory: { total: 100, used: 150 },
      battery: { level: 2, charging: true },
      uptime: 1000,
      online: -5,
      net: { ping: 23, rx: 10, tx: 'x', type: 'wifi', speed: { down: 1, up: 2, latency: 3, at: 4 } },
      speedTest: true,
    })
    expect(info).toEqual({
      kind: 'laptop',
      os: 'Windows 11 Pro',
      version: '1.2.3',
      cpu: { model: 'Ryzen', cores: 16, load: 0.25 },
      memory: { total: 100, used: 100 },
      battery: null,
      uptime: 1000,
      online: null,
      net: { ping: 23, rx: 10, tx: null, type: 'wifi', speed: { down: 1, up: 2, latency: 3, at: 4 } },
      speedTest: true,
    })
  })

  it('knows nothing of a device that sent nothing', () => {
    expect(parseDeviceInfo(null)).toBeNull()
    expect(parseDeviceInfo({ kind: 'toaster' })?.kind).toBeNull()
  })

  it('writes speeds and times for the user', () => {
    expect(formatBitRate(940_000_000)).toBe('940 Mbit/s')
    expect(formatBitRate(12_500_000)).toBe('12,5 Mbit/s')
    expect(formatBitRate(1_200_000_000)).toBe('1,2 Gbit/s')
    expect(formatByteRate(1.5 * 1024 ** 2)).toBe('1,5 MB/s')
    // Number and unit held together by a no-break space.
    expect(formatUptime(12 * 60_000)).toBe('12 Min.')
    expect(formatUptime(3 * 3600_000 + 5 * 60_000)).toBe('3 Std. 5 Min.')
    expect(formatUptime(50 * 3600_000)).toBe('2 T. 2 Std.')
  })
})
