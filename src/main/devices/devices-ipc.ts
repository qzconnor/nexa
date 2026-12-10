import { parseDeviceInfo, parseSpeedTest, type DeviceInfo, type SpeedTest } from '@shared/device-info'
import { ServerLinkInvoke } from '@shared/server-link'
import { handle } from '../ipc'
import type { RemoteClient } from '../remote/remote-client'
import type { DeviceInfoService } from './device-info-service'

/** Several windows (and the sidebar's hover card) may ask in the same moment: one answer for them all. */
const SHARED_MS = 1_500

function instanceOf(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !value || value.length > 64) throw new Error('Ungültiger Parameter: instance')
  return value
}

/**
 * What the devices of the namespace tell about themselves, for the windows (Einstellungen › Geräte, the
 * sidebar): this one's read here, another's asked over the server (`device.info`) and checked, as it
 * comes from another device.
 */
export function registerDevicesIpc(deps: { device: DeviceInfoService; client: RemoteClient; self(): string | null }): void {
  const recent = new Map<string, { at: number; info: Promise<DeviceInfo> }>()

  function info(instance: string | null): Promise<DeviceInfo> {
    const self = instance === null || instance === deps.self()
    const key = self ? '' : instance
    const cached = recent.get(key)
    if (cached && Date.now() - cached.at < SHARED_MS) return cached.info
    const asked = self
      ? deps.device.info()
      : deps.client.request(instance, 'device.info', {}).then((data) => {
          const parsed = parseDeviceInfo(data)
          if (!parsed) throw new Error('Das Gerät hat keine lesbaren Infos geschickt.')
          return parsed
        })
    recent.set(key, { at: Date.now(), info: asked })
    asked.catch(() => recent.delete(key))
    return asked
  }

  async function speedTest(instance: string | null): Promise<SpeedTest> {
    recent.clear()
    if (instance === null || instance === deps.self()) return deps.device.speedTest()
    const result = parseSpeedTest(await deps.client.request(instance, 'device.speedtest', {}))
    if (!result) throw new Error('Das Gerät hat kein lesbares Ergebnis geschickt.')
    return result
  }

  handle(ServerLinkInvoke.deviceInfo, (_e, instance: unknown) => info(instanceOf(instance)))
  handle(ServerLinkInvoke.speedTest, (_e, instance: unknown) => speedTest(instanceOf(instance)))
}
