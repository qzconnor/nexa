import { describe, expect, it } from 'vitest'
import { byteRate, connectionType, cpuLoad, cpuTimes, kindOf, parseNetstatE, parseNetstatIbn, parseProcNetDev, parseWindowsKind } from './system-stats'

const times = (user: number, idle: number) => ({ times: { user, nice: 0, sys: 0, idle, irq: 0 } })

describe('cpu load', () => {
  it('is the busy share of all cores between two readings', () => {
    const before = cpuTimes([times(100, 900), times(100, 900)])
    const after = cpuTimes([times(150, 950), times(200, 900)])
    // 200 ms passed in all, 50 of it idle.
    expect(cpuLoad(before, after)).toBe(0.75)
  })

  it('is unknown when no time passed', () => {
    const same = cpuTimes([times(1, 1)])
    expect(cpuLoad(same, same)).toBeNull()
  })
})

describe('network traffic', () => {
  it('reads netstat -e in any language', () => {
    const german =
      'Schnittstellenstatistik\r\n\r\n                    Empfangen           Gesendet\r\n\r\nBytes                    2030144902      1970035080\r\nUnicastpakete              10372002         6997542\r\n'
    expect(parseNetstatE(german)).toEqual({ rx: 2030144902, tx: 1970035080 })
    expect(parseNetstatE('Interface Statistics\n\n          Received   Sent\nBytes   12   34\n')).toEqual({ rx: 12, tx: 34 })
    expect(parseNetstatE('nothing')).toBeNull()
  })

  it('adds up the real adapters of /proc/net/dev', () => {
    const text = [
      'Inter-|   Receive                                                |  Transmit',
      ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
      '    lo: 5000 10 0 0 0 0 0 0 5000 10 0 0 0 0 0 0',
      '  eth0: 1000 10 0 0 0 0 0 0 2000 10 0 0 0 0 0 0',
      'wlan0: 300 3 0 0 0 0 0 0 400 4 0 0 0 0 0 0',
      'docker0: 9999 1 0 0 0 0 0 0 9999 1 0 0 0 0 0 0',
    ].join('\n')
    expect(parseProcNetDev(text)).toEqual({ rx: 1300, tx: 2400 })
  })

  it('adds up the link rows of netstat -ibn', () => {
    const text = [
      'Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll',
      'lo0        16384 <Link#1>                        100     0      5000      100     0      5000     0',
      'en0        1500  <Link#6>    aa:bb:cc:dd:ee:ff  1000     0    700000      900     0     80000     0',
      'en0        1500  192.168.1     192.168.1.5        1000     -    700000      900     -     80000     -',
    ].join('\n')
    expect(parseNetstatIbn(text)).toEqual({ rx: 700000, tx: 80000 })
  })

  it('counts on over a 32-bit wrap and gives up on a reset', () => {
    expect(byteRate(100, 300, 2000)).toBe(100)
    expect(byteRate(2 ** 32 - 100, 100, 1000)).toBe(200)
    expect(byteRate(2 ** 33, 5, 1000)).toBeNull()
    expect(byteRate(1, 2, 0)).toBeNull()
  })
})

describe('kind of computer', () => {
  it('is a laptop by chassis or battery', () => {
    expect(kindOf([3], false)).toBe('desktop')
    expect(kindOf([10], false)).toBe('laptop')
    expect(kindOf([3], true)).toBe('laptop')
    expect(parseWindowsKind('3;0\r\n')).toBe('desktop')
    expect(parseWindowsKind('31;1\r\n')).toBe('laptop')
    expect(parseWindowsKind(';1')).toBe('laptop')
    expect(parseWindowsKind('')).toBeNull()
  })
})

describe('connection type', () => {
  const v4 = (internal = false) => [{ address: '10.0.0.2', netmask: '', family: 'IPv4' as const, mac: '', internal, cidr: null }]

  it('tells WLAN from LAN by the adapters with an address', () => {
    expect(connectionType({ WLAN: v4(), 'vEthernet (WSL)': v4(), 'Loopback Pseudo-Interface 1': v4(true) }, 'win32')).toBe('wifi')
    expect(connectionType({ Ethernet: v4(), 'vEthernet (Default Switch)': v4() }, 'win32')).toBe('ethernet')
    expect(connectionType({ enp3s0: v4(), docker0: v4() }, 'linux')).toBe('ethernet')
    expect(connectionType({ Ethernet: v4(), WLAN: v4() }, 'win32')).toBeNull()
    expect(connectionType({ en0: v4() }, 'darwin')).toBeNull()
  })
})
