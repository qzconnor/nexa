import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { cpus, networkInterfaces, type CpuInfo, type NetworkInterfaceInfo } from 'node:os'
import type { DeviceKind } from '@shared/device-info'

/**
 * What the operating system tells about this computer, for `device.info`: its kind, the traffic of its
 * network adapters, how it is connected. Each reader gives up quietly (null): an unknown value only
 * leaves a line empty in the window.
 */

const EXEC_TIMEOUT_MS = 5_000

function run(file: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: EXEC_TIMEOUT_MS, encoding: 'utf8', maxBuffer: 1024 * 1024 }, (error, stdout) =>
      resolve(error ? null : stdout),
    )
  })
}

// --- Processor ---------------------------------------------------------------------------------------

/** All cores' time together, and the idle part of it (ms). */
export interface CpuTimes {
  total: number
  idle: number
}

export function cpuTimes(list: readonly Pick<CpuInfo, 'times'>[] = cpus()): CpuTimes {
  let total = 0
  let idle = 0
  for (const { times } of list) {
    total += times.user + times.nice + times.sys + times.idle + times.irq
    idle += times.idle
  }
  return { total, idle }
}

/** The busy share of all cores between two readings (0..1); null when no time passed between them. */
export function cpuLoad(before: CpuTimes, after: CpuTimes): number | null {
  const total = after.total - before.total
  if (total <= 0) return null
  return Math.min(1, Math.max(0, 1 - (after.idle - before.idle) / total))
}

// --- Network traffic -------------------------------------------------------------------------------

export interface NetBytes {
  rx: number
  tx: number
}

/**
 * `netstat -e` of Windows: the line „Bytes“ (the same in every language) with received and sent. Counted
 * in 32 bits on many versions, so it wraps every 4 GiB (`byteRate` copes).
 */
export function parseNetstatE(output: string): NetBytes | null {
  const match = /^\s*Bytes\s+(\d+)\s+(\d+)\s*$/m.exec(output)
  return match ? { rx: Number(match[1]), tx: Number(match[2]) } : null
}

/** Adapters whose traffic counts twice or isn't the computer's own: loopback, bridges and pairs of containers and VMs. */
const VIRTUAL_LINUX = /^(lo|veth|docker|br-|virbr|vnet|tun|tap|cni|flannel|kube)/

/** `/proc/net/dev` of Linux: the received and sent bytes of every real adapter, added up. */
export function parseProcNetDev(text: string): NetBytes | null {
  let rx = 0
  let tx = 0
  let found = false
  for (const line of text.split('\n')) {
    const match = /^\s*([^:\s]+):\s*(.*)$/.exec(line)
    if (!match || VIRTUAL_LINUX.test(match[1]!)) continue
    const fields = match[2]!.trim().split(/\s+/).map(Number)
    if (fields.length < 9 || fields.some((n) => !Number.isFinite(n))) continue
    rx += fields[0]!
    tx += fields[8]!
    found = true
  }
  return found ? { rx, tx } : null
}

/** `netstat -ibn` of macOS: the byte counts of each adapter's link row, without the loopback. */
export function parseNetstatIbn(output: string): NetBytes | null {
  const lines = output.split('\n')
  const header = lines[0]?.trim().split(/\s+/) ?? []
  const ibytes = header.indexOf('Ibytes')
  const obytes = header.indexOf('Obytes')
  if (ibytes < 0 || obytes < 0) return null
  let rx = 0
  let tx = 0
  let found = false
  for (const line of lines.slice(1)) {
    const fields = line.trim().split(/\s+/)
    // A row without an address has one column less, counted from its end.
    if (!fields[0] || fields[0].startsWith('lo') || !fields[2]?.startsWith('<Link')) continue
    const shift = header.length - fields.length
    const received = Number(fields[ibytes - shift])
    const sent = Number(fields[obytes - shift])
    if (!Number.isFinite(received) || !Number.isFinite(sent)) continue
    rx += received
    tx += sent
    found = true
  }
  return found ? { rx, tx } : null
}

export async function readNetBytes(platform = process.platform): Promise<NetBytes | null> {
  if (platform === 'win32') {
    const output = await run('netstat', ['-e'])
    return output ? parseNetstatE(output) : null
  }
  if (platform === 'linux') {
    const text = await readFile('/proc/net/dev', 'utf8').catch(() => null)
    return text ? parseProcNetDev(text) : null
  }
  if (platform === 'darwin') {
    const output = await run('netstat', ['-ibn'])
    return output ? parseNetstatIbn(output) : null
  }
  return null
}

const WRAP_32 = 2 ** 32

/** Bytes a second from one reading to the next; a counter of 32 bits that wrapped counts on, a reset one gives null. */
export function byteRate(before: number, after: number, ms: number): number | null {
  if (ms <= 0) return null
  let delta = after - before
  if (delta < 0) {
    if (before >= WRAP_32) return null
    delta += WRAP_32
  }
  return (delta * 1000) / ms
}

// --- How it is connected ---------------------------------------------------------------------------

/** Adapters of VMs, VPNs and containers: they say nothing about the line to the internet. */
const VIRTUAL_ADAPTER = /vethernet|virtual|vmware|vbox|hyper-v|docker|wsl|loopback|tailscale|zerotier|wireguard|openvpn|tap|tun|bluetooth|^lo|^veth|^br-|^virbr|^utun|^awdl|^llw|^bridge/i
const WIFI_ADAPTER = /wi-?fi|wlan|wireless|^wl/i
const ETHERNET_ADAPTER = /ethernet|^eth|^en[opsx]/i

/**
 * „wifi“ or „ethernet“ from the names of the adapters with an address, where they say so (Windows calls
 * them „WLAN“ or „Ethernet“, Linux `wl…` and `en…`). With both, or neither, null: which one carries the
 * traffic isn't to be told from here. macOS names all of them `en…`.
 */
export function connectionType(adapters: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(), platform = process.platform): 'wifi' | 'ethernet' | null {
  if (platform === 'darwin') return null
  let wifi = false
  let ethernet = false
  for (const [name, addresses] of Object.entries(adapters)) {
    if (VIRTUAL_ADAPTER.test(name) || !addresses?.some((a) => !a.internal && a.family === 'IPv4')) continue
    if (WIFI_ADAPTER.test(name)) wifi = true
    else if (ETHERNET_ADAPTER.test(name)) ethernet = true
  }
  return wifi === ethernet ? null : wifi ? 'wifi' : 'ethernet'
}

// --- What kind of computer -------------------------------------------------------------------------

/** SMBIOS chassis types of portables: portable, laptop, notebook, hand held, sub notebook, tablet, convertible, detachable. */
const PORTABLE_CHASSIS = new Set([8, 9, 10, 11, 14, 30, 31, 32])

/** A laptop by its chassis, or by a battery where the chassis says nothing clear. */
export function kindOf(chassis: readonly number[], battery: boolean): DeviceKind {
  if (chassis.some((type) => PORTABLE_CHASSIS.has(type))) return 'laptop'
  return battery ? 'laptop' : 'desktop'
}

/** Chassis types and whether there's a battery, as the PowerShell line in `readKind` prints them: `3,9;1`. */
export function parseWindowsKind(output: string): DeviceKind | null {
  const match = /^\s*([\d,\s]*);\s*(\d+)\s*$/m.exec(output)
  if (!match) return null
  const chassis = match[1]!.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0)
  return kindOf(chassis, Number(match[2]) > 0)
}

const WINDOWS_KIND_SCRIPT =
  "$c = (Get-CimInstance Win32_SystemEnclosure -ErrorAction SilentlyContinue).ChassisTypes -join ','; $b = @(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue).Count; \"$c;$b\""

/** Desktop or laptop, asked once: on Windows a PowerShell takes a second. */
export async function readKind(platform = process.platform): Promise<DeviceKind | null> {
  if (platform === 'win32') {
    const output = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_KIND_SCRIPT])
    return output ? parseWindowsKind(output) : null
  }
  if (platform === 'linux') {
    const chassis = Number((await readFile('/sys/class/dmi/id/chassis_type', 'utf8').catch(() => '')).trim())
    const supplies = await readdir('/sys/class/power_supply').catch(() => [] as string[])
    return kindOf(Number.isInteger(chassis) && chassis > 0 ? [chassis] : [], supplies.some((name) => /^BAT/i.test(name)))
  }
  if (platform === 'darwin') {
    const model = await run('sysctl', ['-n', 'hw.model'])
    return model === null ? null : /book/i.test(model) ? 'laptop' : 'desktop'
  }
  return null
}

/** „macOS 15.2“ rather than Darwin's kernel version, which `os.version()` gives there. */
export async function osName(version: string, release: string, platform = process.platform): Promise<string> {
  if (platform === 'darwin') {
    const product = await run('sw_vers', ['-productVersion'])
    return product ? `macOS ${product.trim()}` : `macOS (Darwin ${release})`
  }
  if (platform === 'linux') {
    const text = await readFile('/etc/os-release', 'utf8').catch(() => '')
    const pretty = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(text)?.[1]
    return pretty ?? `Linux ${release}`
  }
  // „Windows 11 Pro“: the build number after it says little to the user.
  return version.trim() || `${platform} ${release}`
}
