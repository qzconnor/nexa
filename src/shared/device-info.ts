/**
 * What a device of the namespace tells the others about itself (Einstellungen › Geräte, the device in
 * the sidebar): what it is, how busy it is, its battery, its network and how long it has been up. Asked
 * over Remote Control with `device.info` (`shared/remote.ts`) by every member, whatever its level: none
 * of it is about chats or files. The PWA of nexa-server answers it too, with what a browser knows.
 */

/** What a device is, for its icon: a computer with or without a battery, a phone, a tablet, a browser on a computer. */
export type DeviceKind = 'desktop' | 'laptop' | 'phone' | 'tablet' | 'browser'
export const DEVICE_KINDS: readonly DeviceKind[] = ['desktop', 'laptop', 'phone', 'tablet', 'browser']

export const DEVICE_KIND_LABELS: Record<DeviceKind, string> = {
  desktop: 'PC',
  laptop: 'Laptop',
  phone: 'Handy',
  tablet: 'Tablet',
  browser: 'Browser',
}

/** A speed test of the device's internet connection. */
export interface SpeedTest {
  /** Download and upload in bits a second. */
  down: number
  up: number
  /** Round trip to the test's server in ms (median of a few). */
  latency: number
  /** When it ran, by the device's clock. */
  at: number
}

export interface DeviceInfo {
  kind: DeviceKind | null
  /** „Windows 11 Pro“, „macOS 15.2“, „Android 15“. */
  os: string | null
  /** Nexa's version there (the web app's for the PWA). */
  version: string | null
  /** Its processor: `load` is 0..1 over the last few seconds, null until it has measured twice. */
  cpu: { model: string | null; cores: number; load: number | null } | null
  /** Its memory in bytes. */
  memory: { total: number; used: number } | null
  /** Only a device that has one: `level` is 0..1. */
  battery: { level: number; charging: boolean } | null
  /** Milliseconds since the device started; null where it can't tell (a browser). */
  uptime: number | null
  /** Milliseconds it has been connected to the server without a break. */
  online: number | null
  net: {
    /** Round trip to the nexa-server in ms, just measured. */
    ping: number | null
    /** Bytes a second the whole device received and sent over the last few seconds. */
    rx: number | null
    tx: number | null
    /** How it is connected, as far as it knows: „wifi“, „ethernet“, „cellular“ or a browser's guess („4g“). */
    type: string | null
    /** The last speed test, if any ran. */
    speed: SpeedTest | null
  }
  /** It runs a speed test when another device asks (`device.speedtest`). */
  speedTest: boolean
}

/** A device asks the others this often while it shows their info, and its own. */
export const DEVICE_INFO_POLL_MS = 5_000

// --- Checking what another device sent -------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A finite number from `min` to `max`, else null. */
function num(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null
}

function text(value: unknown, max = 128): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null
}

export function isDeviceKind(value: unknown): value is DeviceKind {
  return typeof value === 'string' && (DEVICE_KINDS as readonly string[]).includes(value)
}

export function parseSpeedTest(value: unknown): SpeedTest | null {
  if (!isRecord(value)) return null
  const down = num(value.down)
  const up = num(value.up)
  const latency = num(value.latency, 0, 600_000)
  const at = num(value.at)
  return down === null || up === null || latency === null || at === null ? null : { down, up, latency, at }
}

/** A `device.info` answer, every field checked on its own: a field that doesn't fit is unknown, not an error. */
export function parseDeviceInfo(value: unknown): DeviceInfo | null {
  if (!isRecord(value)) return null
  const cpu = isRecord(value.cpu) ? value.cpu : null
  const memory = isRecord(value.memory) ? value.memory : null
  const battery = isRecord(value.battery) ? value.battery : null
  const net = isRecord(value.net) ? value.net : {}
  const cores = cpu ? num(cpu.cores, 1, 4096) : null
  const total = memory ? num(memory.total, 1) : null
  const used = memory ? num(memory.used) : null
  const level = battery ? num(battery.level, 0, 1) : null
  return {
    kind: isDeviceKind(value.kind) ? value.kind : null,
    os: text(value.os),
    version: text(value.version, 64),
    cpu: cpu && cores !== null ? { model: text(cpu.model), cores, load: num(cpu.load, 0, 1) } : null,
    memory: total !== null && used !== null ? { total, used: Math.min(used, total) } : null,
    battery: battery && level !== null ? { level, charging: battery.charging === true } : null,
    uptime: num(value.uptime),
    online: num(value.online),
    net: {
      ping: num(net.ping, 0, 600_000),
      rx: num(net.rx),
      tx: num(net.tx),
      type: text(net.type, 32),
      speed: parseSpeedTest(net.speed),
    },
    speedTest: value.speedTest === true,
  }
}

// --- For the user ----------------------------------------------------------------------------------

const oneDecimal = new Intl.NumberFormat('de', { maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat('de', { maximumFractionDigits: 0 })

/** A speed in bits a second: „940 Mbit/s“, „12,5 Mbit/s“, „800 kbit/s“. */
export function formatBitRate(bits: number): string {
  if (bits >= 1e9) return `${oneDecimal.format(bits / 1e9)} Gbit/s`
  if (bits >= 1e6) return `${(bits >= 1e8 ? integer : oneDecimal).format(bits / 1e6)} Mbit/s`
  return `${integer.format(bits / 1e3)} kbit/s`
}

/** Traffic in bytes a second: „1,2 MB/s“, „340 KB/s“, „0 KB/s“. */
export function formatByteRate(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${oneDecimal.format(bytes / 1024 ** 3)} GB/s`
  if (bytes >= 1024 ** 2) return `${oneDecimal.format(bytes / 1024 ** 2)} MB/s`
  return `${integer.format(bytes / 1024)} KB/s`
}

/** How long something has been up: „12 Min.“, „3 Std. 5 Min.“, „4 T. 2 Std.“. */
export function formatUptime(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  // A no-break space in each figure: in a narrow card „53“ and „Min.“ must not end up on two lines.
  if (minutes < 60) return `${minutes} Min.`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} Std. ${minutes % 60} Min.`
  return `${Math.floor(hours / 24)} T. ${hours % 24} Std.`
}

/** A share as percent: „42 %“. */
export function formatPercent(share: number): string {
  return `${integer.format(Math.round(share * 100))} %`
}

/** How a device is connected, for the user. */
export function connectionLabel(type: string | null): string | null {
  switch (type) {
    case null:
      return null
    case 'wifi':
      return 'WLAN'
    case 'ethernet':
      return 'LAN'
    case 'cellular':
      return 'Mobilfunk'
    default:
      return type.toUpperCase()
  }
}
