import { reactive, ref, shallowReactive, watch } from 'vue'
import {
  trimLog,
  type BrowserActivity,
  type BrowserControlState,
  type BrowserFrame,
  type BrowserFrameUpdate,
  type BrowserTabInfo,
  type BrowserTabsState,
} from '@shared/browser'
import { BrowserEvent, BrowserInvoke } from '@shared/browser-ipc'
import { onDeviceEvent, scopedStore } from './device'
import { useDevicesStore } from './devices'

/** Lines of a browser's log kept here, as many as the device keeps. */
const LOG_LIMIT = 300
/** After a failed ask (the device went, or didn't answer in time) the next one waits, longer each time. */
const RETRY_MS = [2_000, 5_000, 15_000, 30_000]
/** An answer without a picture this quick means the device has none to give now: the next ask waits a moment. */
const QUICK_MS = 1_000
const PAUSE_MS = 3_000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * The browser beside the chats of another device (Remote Control), to watch what an agent does there:
 * its tabs, who drives them, their logs and pictures of the pages, for the browser cards in that
 * device's chats (BrowserCard). The pages run there and are used there; this one only looks on. The
 * pictures come one at a time as the card asks (`browser:next-frame`), so a slow connection gets fewer.
 */
export const useDeviceBrowserStore = scopedStore('deviceBrowser', (device) => {
  const tabs = ref<BrowserTabInfo[]>([])
  const shown = ref<Record<string, string>>({})
  const controls = reactive(new Map<string, BrowserControlState>())
  /** The tab each chat's agent drove last. */
  const lastDriven = reactive(new Map<string, string>())
  const logs = reactive(new Map<string, BrowserActivity[]>())
  /** The newest picture of each watched tab's page. */
  const frames = shallowReactive(new Map<string, BrowserFrame>())
  /** Pictures cards keep of how the page looked when their part of the chat was over (this run only). */
  const stills = shallowReactive(new Map<string, BrowserFrame>())
  /** The device shows its browser to this one; a Nexa there from before doesn't. */
  const available = ref(false)
  /** It answered (or failed to) at least once: `available` says something. */
  const checked = ref(false)

  const invoke = <T>(ch: string, ...args: unknown[]): Promise<T> =>
    device ? window.api.remote.invoke<T>(device, ch, args) : Promise.reject(new Error('Kein anderes Gerät.'))

  function setTabs(state: BrowserTabsState): void {
    tabs.value = state.tabs
    shown.value = state.shown
  }

  function setControl(id: string, control: BrowserControlState | null): void {
    if (!control) {
      controls.delete(id)
      return
    }
    controls.set(id, control)
    if (control.busy) lastDriven.set(control.sessionId, id)
  }

  function addActivity(id: string, activity: BrowserActivity): void {
    const log = logs.get(id)
    if (!log) return
    const index = log.findIndex((a) => a.id === activity.id)
    if (index >= 0) log[index] = activity
    else {
      log.push(activity)
      trimLog(log, LOG_LIMIT)
    }
  }

  async function loadLog(id: string): Promise<void> {
    try {
      logs.set(id, await invoke<BrowserActivity[]>(BrowserInvoke.log, id))
    } catch {
      // Without its log the card only misses what the agent does right now.
    }
  }

  async function load(): Promise<void> {
    try {
      const [state, all] = await Promise.all([
        invoke<BrowserTabsState>(BrowserInvoke.tabs),
        invoke<Record<string, BrowserControlState>>(BrowserInvoke.controls),
      ])
      setTabs(state)
      controls.clear()
      for (const [id, control] of Object.entries(all)) setControl(id, control)
      available.value = true
      // Lines may have gone by meanwhile.
      for (const id of [...logs.keys()]) void loadLog(id)
    } catch {
      available.value = false
    }
    checked.value = true
  }

  if (device) {
    onDeviceEvent<[BrowserTabsState]>(device, BrowserEvent.tabs, (state) => setTabs(state))
    onDeviceEvent<[string, BrowserControlState | null]>(device, BrowserEvent.control, setControl)
    onDeviceEvent<[string, BrowserActivity]>(device, BrowserEvent.activity, addActivity)
    void load()
    // What came while this device wasn't watching is lost: read anew (as the git store does).
    window.api.remote.onResync((id) => {
      if (id === device) void load()
    })
    const devices = useDevicesStore()
    watch(
      () => devices.devices.find((d) => d.id === device)?.state === 'ready',
      (ready, before) => {
        if (ready && before === false) void load()
      },
    )
  }

  const tab = (id: string | null): BrowserTabInfo | null => (id ? (tabs.value.find((t) => t.id === id) ?? null) : null)
  const tabsOf = (sessionId: string) => tabs.value.filter((t) => t.sessionId === sessionId)

  /** The tab the chat's agent works in: the one it drives, else the one it drove last, else the shown one. */
  function agentTab(sessionId: string): string | null {
    const own = tabsOf(sessionId)
    const driving = own.find((t) => controls.get(t.id)?.busy) ?? own.find((t) => controls.get(t.id)?.active)
    if (driving) return driving.id
    const last = lastDriven.get(sessionId)
    if (last && own.some((t) => t.id === last)) return last
    return shown.value[sessionId] ?? null
  }

  /** How many cards watch each tab; its pictures come while one does. */
  const watching = new Map<string, number>()
  const polling = new Set<string>()
  /** The number of the last picture of each tab, for the next ask. */
  const seqs = new Map<string, number>()

  /** Asks for one picture after the other while a card watches the tab. */
  async function poll(id: string): Promise<void> {
    if (polling.has(id)) return
    polling.add(id)
    let failures = 0
    try {
      while (watching.has(id) && available.value) {
        const asked = Date.now()
        try {
          const update = await invoke<BrowserFrameUpdate | null>(BrowserInvoke.nextFrame, id, seqs.get(id) ?? null)
          failures = 0
          if (update) {
            seqs.set(id, update.seq)
            frames.set(id, update.frame)
          } else if (Date.now() - asked < QUICK_MS) await sleep(PAUSE_MS)
        } catch {
          await sleep(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]!)
        }
      }
    } finally {
      polling.delete(id)
    }
  }

  watch(available, (on) => {
    if (on) for (const id of watching.keys()) void poll(id)
  })

  /** Pictures of a tab's page come while watched, and its log; returns the end of watching. */
  function watchFrames(id: string): () => void {
    watching.set(id, (watching.get(id) ?? 0) + 1)
    if (!logs.has(id)) void loadLog(id)
    void poll(id)
    let done = false
    return () => {
      if (done) return
      done = true
      const count = (watching.get(id) ?? 1) - 1
      if (count > 0) watching.set(id, count)
      else watching.delete(id)
    }
  }

  return { tabs, shown, controls, logs, frames, stills, available, checked, tab, tabsOf, agentTab, watchFrames }
})
