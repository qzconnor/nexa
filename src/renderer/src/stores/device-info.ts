import { defineStore } from 'pinia'
import { computed, onScopeDispose, reactive, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { DEVICE_INFO_POLL_MS, isDeviceKind, type DeviceInfo, type DeviceKind } from '@shared/device-info'
import type { LinkedDevice } from '@shared/server-link'
import { errorMessage } from '@/lib/errors'
import { useServerLinkStore } from './server-link'

export interface DeviceInfoEntry {
  info: DeviceInfo | null
  /** When `info` came, by this window's clock: its `uptime` and `online` count from then. */
  at: number
  error: string | null
}

const KINDS_KEY = 'nexa.deviceKinds'

function storedKinds(): Record<string, DeviceKind> {
  try {
    const raw = JSON.parse(localStorage.getItem(KINDS_KEY) ?? '{}') as unknown
    if (typeof raw !== 'object' || raw === null) return {}
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, DeviceKind] => isDeviceKind(e[1])))
  } catch {
    return {}
  }
}

/**
 * What the devices of the namespace tell about themselves (`shared/device-info.ts`), asked every few
 * seconds while something on screen shows them (`useDeviceInfo`), and never otherwise: each look at
 * another device is a message over the server. What each device is (PC, laptop, phone) is kept, so the
 * right icon shows while it is offline.
 */
export const useDeviceInfoStore = defineStore('deviceInfo', () => {
  const link = useServerLinkStore()
  const entries = reactive(new Map<string, DeviceInfoEntry>())
  const kinds = ref<Record<string, DeviceKind>>(storedKinds())
  const testing = reactive(new Set<string>())
  /** How many views show each device. */
  const shown = new Map<string, number>()
  let timer: ReturnType<typeof setInterval> | null = null
  const asking = new Set<string>()

  const selfId = computed(() => link.state?.instance ?? null)

  /** Can be asked now: this device always, another while both are connected and it proved it's a member. */
  function reachable(id: string): boolean {
    if (id === selfId.value) return true
    const device = link.state?.devices.find((d) => d.id === id)
    return link.state?.status === 'online' && !!device?.online && device.trusted
  }

  async function ask(id: string): Promise<void> {
    if (asking.has(id) || !reachable(id)) return
    asking.add(id)
    try {
      const info = await window.api.serverLink.deviceInfo(id === selfId.value ? null : id)
      entries.set(id, { info, at: Date.now(), error: null })
      if (info.kind && kinds.value[id] !== info.kind) {
        kinds.value = { ...kinds.value, [id]: info.kind }
        try {
          localStorage.setItem(KINDS_KEY, JSON.stringify(kinds.value))
        } catch {
          // Storage off: only for this run.
        }
      }
    } catch (error) {
      // What came before stays: one lost answer over the server shouldn't empty the card.
      const before = entries.get(id)
      entries.set(id, { info: before?.info ?? null, at: before?.at ?? 0, error: errorMessage(error) })
    } finally {
      asking.delete(id)
    }
  }

  function tick(): void {
    // A hidden window looks at nothing.
    if (document.visibilityState === 'hidden') return
    for (const id of shown.keys()) void ask(id)
  }

  /** Shows the devices as long as the returned function isn't called; asks at once for those new. */
  function show(ids: readonly string[]): () => void {
    for (const id of ids) {
      const count = shown.get(id) ?? 0
      shown.set(id, count + 1)
      if (!count) void ask(id)
    }
    timer ??= setInterval(tick, DEVICE_INFO_POLL_MS)
    return () => {
      for (const id of ids) {
        const count = (shown.get(id) ?? 1) - 1
        if (count > 0) shown.set(id, count)
        else shown.delete(id)
      }
      if (!shown.size && timer) {
        clearInterval(timer)
        timer = null
      }
    }
  }

  /** What a device is: as it said last, else as its role suggests. */
  function kindOf(device: Pick<LinkedDevice, 'id' | 'role'>): DeviceKind {
    return entries.get(device.id)?.info?.kind ?? kinds.value[device.id] ?? (device.role === 'host' ? 'desktop' : 'phone')
  }

  async function speedTest(id: string): Promise<void> {
    if (testing.has(id)) return
    testing.add(id)
    try {
      const speed = await window.api.serverLink.speedTest(id === selfId.value ? null : id)
      // Shown at once: the asking after it can get lost over the server, the result shouldn't.
      const entry = entries.get(id)
      if (entry?.info) entries.set(id, { ...entry, info: { ...entry.info, net: { ...entry.info.net, speed } } })
      await ask(id)
    } finally {
      testing.delete(id)
    }
  }

  return { entries, testing, show, kindOf, speedTest, refresh: ask }
})

/** The info of these devices, asked for while the calling component lives. */
export function useDeviceInfo(ids: MaybeRefOrGetter<readonly string[]>): void {
  const store = useDeviceInfoStore()
  let hide: (() => void) | null = null
  watch(
    () => [...toValue(ids)].sort().join(' '),
    () => {
      hide?.()
      hide = store.show(toValue(ids))
    },
    { immediate: true },
  )
  onScopeDispose(() => hide?.())
}
