import { join } from 'node:path'
import { cpus, freemem, release, totalmem, uptime, version } from 'node:os'
import { parseSpeedTest, type DeviceInfo, type DeviceKind, type SpeedTest } from '@shared/device-info'
import { readJson, writeJsonAtomic } from '../lib/json-file'
import { runSpeedTest, SpeedTestError, type SpeedTestDeps } from './speed-test'
import { byteRate, connectionType, cpuLoad, cpuTimes, osName, readKind, readNetBytes, type CpuTimes, type NetBytes } from './system-stats'

/** Readings closer together than this give the values of the last interval again: their rates would mostly be noise. */
const MIN_INTERVAL_MS = 1_000
/** Without a reading this recent, a first one is taken a moment before the answer. */
const STALE_MS = 60_000
const FIRST_GAP_MS = 600

export interface DeviceInfoDeps {
  userDataDir: string
  version: string
  /** The battery as a window of this app reads it (`navigator.getBattery`); null without a window. */
  battery(): Promise<{ level: number; charging: boolean } | null>
  /** Round trip to the nexa-server now, in ms; null while not connected. */
  ping(): Promise<number | null>
  /** Since when this device is connected to the server without a break (ms, its clock); null while it isn't. */
  onlineSince(): number | null
  fetch: SpeedTestDeps['fetch']
  platform?: NodeJS.Platform
  now?: () => number
  log?: (message: string) => void
}

interface Reading {
  at: number
  cpu: CpuTimes
  net: NetBytes | null
}

interface Rates {
  load: number | null
  rx: number | null
  tx: number | null
}

/**
 * What this device tells about itself (`device.info`): read when asked, the load and the traffic from
 * the reading before (another device asks every few seconds while it shows them), and the last speed
 * test, kept across restarts in `device.json`.
 */
export class DeviceInfoService {
  private kind: Promise<DeviceKind | null> | null = null
  private os: Promise<string | null> | null = null
  private reading: Reading | null = null
  private rates: Rates = { load: null, rx: null, tx: null }
  private speed: SpeedTest | null = null
  private testing: Promise<SpeedTest> | null = null
  private readonly file: string
  private loaded: Promise<void> | null = null

  constructor(private readonly deps: DeviceInfoDeps) {
    this.file = join(deps.userDataDir, 'device.json')
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private load(): Promise<void> {
    this.loaded ??= readJson<{ speed?: unknown }>(this.file).then(
      (data) => void (this.speed ??= parseSpeedTest(data?.speed)),
      () => undefined,
    )
    return this.loaded
  }

  async info(): Promise<DeviceInfo> {
    const platform = this.deps.platform ?? process.platform
    this.kind ??= readKind(platform).catch(() => null)
    this.os ??= osName(version(), release(), platform).catch(() => null)
    const [kind, os, rates, ping, battery] = await Promise.all([
      this.kind,
      this.os,
      this.measure(),
      this.deps.ping().catch(() => null),
      this.kind.then((k) => (k === 'desktop' ? null : this.deps.battery().catch(() => null))),
      this.load(),
    ])
    const list = cpus()
    const since = this.deps.onlineSince()
    const total = totalmem()
    return {
      kind,
      os,
      version: this.deps.version,
      cpu: list.length ? { model: list[0]!.model.trim() || null, cores: list.length, load: rates.load } : null,
      memory: { total, used: Math.max(0, total - freemem()) },
      // A desktop's Chromium tells of a full battery that is charging: only a laptop's counts.
      battery: kind === 'laptop' ? battery : null,
      uptime: Math.round(uptime() * 1000),
      online: since === null ? null : Math.max(0, this.now() - since),
      net: { ping, rx: rates.rx, tx: rates.tx, type: connectionType(undefined, platform), speed: this.speed },
      speedTest: true,
    }
  }

  /** Load and traffic since the reading before; the first time two readings a moment apart. */
  private async measure(): Promise<Rates> {
    let before = this.reading
    if (!before || this.now() - before.at > STALE_MS) {
      before = await this.read()
      await new Promise((resolve) => setTimeout(resolve, FIRST_GAP_MS))
    } else if (this.now() - before.at < MIN_INTERVAL_MS) {
      return this.rates
    }
    const after = await this.read()
    const ms = after.at - before.at
    this.reading = after
    this.rates = {
      load: cpuLoad(before.cpu, after.cpu),
      rx: before.net && after.net ? byteRate(before.net.rx, after.net.rx, ms) : null,
      tx: before.net && after.net ? byteRate(before.net.tx, after.net.tx, ms) : null,
    }
    return this.rates
  }

  private async read(): Promise<Reading> {
    const net = await readNetBytes(this.deps.platform ?? process.platform).catch(() => null)
    return { at: this.now(), cpu: cpuTimes(), net }
  }

  /** Runs a speed test, or joins the one running; kept as the device's last one. */
  speedTest(): Promise<SpeedTest> {
    this.testing ??= runSpeedTest({ fetch: this.deps.fetch })
      .then(async (result) => {
        this.speed = result
        await writeJsonAtomic(this.file, { speed: result }).catch((error: unknown) => this.deps.log?.(`device.json not written: ${String(error)}`))
        return result
      })
      .catch((error: unknown) => {
        this.deps.log?.(`speed test failed: ${String(error)}${error instanceof Error && error.cause ? ` (${String(error.cause)})` : ''}`)
        throw new Error(error instanceof SpeedTestError ? `Speedtest fehlgeschlagen: ${error.message}` : 'Speedtest fehlgeschlagen.')
      })
      .finally(() => (this.testing = null))
    return this.testing
  }
}
