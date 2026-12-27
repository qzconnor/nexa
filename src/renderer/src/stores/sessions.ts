import { computed, isReactive, reactive, ref, shallowReactive, watch } from 'vue'
import { toast } from 'vue-sonner'
import { isUnread, type ChatItem, type InteractionResponse, type SessionEvent, type SessionRuntime, type UserItem } from '@shared/chat'
import { SESSIONS_OLDER, type RemoteItems } from '@shared/remote'
import type { SendInput, SessionCreateInput, SessionMeta, SessionMoveInput, SessionRemoveResult, SessionUpdateInput } from '@shared/types'
import { keepSame, keepSet } from '@/lib/kept-identity'
import { chatKey } from '@/lib/session-tree'
import { useAppStore } from './app'
import { useChatWindowsStore } from './chat-windows'
import { apiOf, scopedStore, useShownDeviceStore } from './device'
import { useKeptHereStore } from './kept-here'
import { useProjectsStore } from './projects'
import { useUiStore } from './ui'

/**
 * The chat of an opened session. Reactive by hand (`followed`): the list says when an item comes, goes
 * or is replaced; of the items only those that still stream are followed themselves. A long chat has
 * thousands, and making and tracking a proxy of each cost time and memory on every pass over them.
 */
export interface SessionChat {
  items: ChatItem[]
  index: Map<string, number>
  loaded: boolean
  /**
   * Counts the texts that got their first words while streaming. The timeline's blocks depend on it
   * instead of on every text (MessageList): they only change when a text stops being empty.
   */
  textShown: number
  /**
   * Items before `items` not here yet: another device's long chat comes with its newest items, the ones
   * before as the user scrolls up (`loadOlder`). 0 for this device's chats.
   */
  older: number
  loadingOlder: boolean
}

const IDLE: SessionRuntime = { status: 'idle', connected: false }
/**
 * Chats kept loaded; the ones not looked at for a while go (opened again, they load anew). Another
 * device's are few: each one's items and streamed text come over the server while it is loaded. This
 * device's cost memory, tens of megabytes for a long one, and a window stays open for days.
 */
const REMOTE_CHATS_KEPT = 4
const LOCAL_CHATS_KEPT = 10
/**
 * Streamed text is taken in at most this often: a CLI sends it in pieces of a few letters, hundreds a
 * second with several agents, and each one ran every computed and component that follows the text.
 */
const DELTA_MS = 40

/** An item as the chat holds it: followed itself while more of its text or output is to come. */
function followed(item: ChatItem): ChatItem {
  const grows = item.kind === 'tool' ? item.status === 'running' || item.status === 'pending' : (item.kind === 'assistant' || item.kind === 'thinking') && item.streaming
  return grows ? shallowReactive(item) : item
}

/** Items as read from the device, as the chat holds them. */
function listOf(items: ChatItem[]): ChatItem[] {
  return shallowReactive(items.map(followed))
}

/**
 * Every session of a device (`scopedStore`: this one's, or another's it controls), the runtime of those
 * that run, and the chat of the ones opened in this window. The main process sends each item and each
 * piece of streamed text; a chat that is still loading ignores them: what came before its answer is in
 * the answer (one pipe keeps the order, also over the server to another device).
 */
export const useSessionsStore = scopedStore('sessions', (device) => {
  const api = apiOf(device)
  /** Every session the main process has, also those about to be deleted. */
  const all = ref<SessionMeta[]>([])
  /** Deleted, but for a few seconds still to be brought back (useChatRemoval): gone from every list. */
  const hidden = reactive(new Set<string>())
  /** Another device's: with what this one keeps of its chats for itself (pins, archive, titles). */
  const kept = device ? useKeptHereStore(device) : null
  const metas = computed(() => {
    const list = hidden.size ? all.value.filter((m) => !hidden.has(m.id)) : all.value
    return kept ? list.map(kept.chatView) : list
  })
  const runtimes = reactive(new Map<string, SessionRuntime>())
  const chats = shallowReactive(new Map<string, SessionChat>())
  const activeId = ref<string | null>(null)
  let listening = false

  const active = computed(() => metas.value.find((m) => m.id === activeId.value) ?? null)
  /**
   * Chats that finished a turn no window of any device has shown since (`isUnread`, kept by the device
   * the chat is on); the one on screen here is being read.
   */
  const unread = computed<Set<string>>((old) => keepSet(old, new Set(metas.value.filter((m) => m.id !== activeId.value && isUnread(m)).map((m) => m.id))))
  // The chat on screen, in a window in front, is read: said once per finished turn. In a window in the
  // background it waits until the window comes to the front, so the phone's inbox still shows it.
  const app = useAppStore()
  watch(
    () => {
      const meta = active.value
      return meta && isUnread(meta) && app.windowState.focused ? `${meta.id}:${meta.finishedAt}` : null
    },
    (key) => {
      if (key && activeId.value) void api.sessions.seen(activeId.value).catch(() => undefined)
    },
  )
  const activeChat = computed(() => (activeId.value ? chats.get(activeId.value) : undefined))
  const activeRuntime = computed(() => (activeId.value ? runtime(activeId.value) : IDLE))

  // A chat opened on another device closes this device's one: one chat is on screen.
  const shown = useShownDeviceStore()
  shown.register(device, () => (activeId.value = null))

  /** In a window of its own (this device's chats only: another's don't go into windows). */
  function elsewhere(id: string): boolean {
    return !device && useChatWindowsStore().elsewhere(id)
  }

  function runtime(id: string): SessionRuntime {
    return runtimes.get(id) ?? IDLE
  }

  /**
   * The user's waiting prompts, taken back to change them: gone from below the chat at once, not only
   * when the runtime of another device's chat comes over the server.
   */
  async function withdrawQueued(id: string): Promise<UserItem[]> {
    const back = await api.sessions.withdrawQueued(id)
    const current = runtimes.get(id)
    if (back.length && current?.queued) {
      const gone = new Set(back.map((u) => u.id))
      const { queued, ...rest } = current
      const left = queued.filter((u) => !gone.has(u.id))
      runtimes.set(id, left.length ? { ...rest, queued: left } : rest)
    }
    if (!device) return back
    const here = await Promise.all(back.map((user) => withImagesHere(device, id, user)))
    const lost = back.reduce((n, user, i) => n + (user.images?.length ?? 0) - (here[i].images?.length ?? 0), 0)
    if (lost) toast.warning(lost === 1 ? 'Ein Bild ließ sich nicht vom anderen Gerät holen' : `${lost} Bilder ließen sich nicht vom anderen Gerät holen`)
    return here
  }

  /**
   * Another device's prompt names its pictures by paths there, but the composer shows and sends files
   * of this one (`imagesFor`): they come here as copies, through the device (`promptImage` there).
   */
  async function withImagesHere(device: string, id: string, user: UserItem): Promise<UserItem> {
    if (!user.images?.length) return user
    const copies = await Promise.all(
      user.images.map((path) =>
        window.api.remote.downloadImage(device, id, path).catch((error: unknown) => {
          console.warn('[sessions] picture of another device not copied', error)
          return null
        }),
      ),
    )
    const images = copies.filter((path): path is string => !!path)
    const { images: _, ...rest } = user
    return images.length ? { ...rest, images } : rest
  }

  function get(id: string | null | undefined): SessionMeta | undefined {
    return id ? metas.value.find((m) => m.id === id) : undefined
  }

  function byProject(projectId: string): SessionMeta[] {
    return metas.value.filter((m) => m.projectId === projectId && !m.archived)
  }

  /** The folder a chat's agent works in: its own in the project, else the project's. */
  function cwdOf(meta: SessionMeta | null | undefined): string | null {
    if (!meta) return null
    return meta.cwd ?? useProjectsStore(device).get(meta.projectId)?.path ?? null
  }

  /** The list and what runs; again after another device lost track (Remote Control): its events start once. */
  async function load(): Promise<void> {
    const [list, current] = await Promise.all([api.sessions.list(), api.sessions.runtimes()])
    all.value = keepSame(all.value, list)
    for (const [id, state] of Object.entries(current)) if (!runtimes.has(id) || device) runtimes.set(id, state)
    // What ran and stopped meanwhile isn't in `current`: idle.
    if (device) for (const id of [...runtimes.keys()]) if (!(id in current)) runtimes.delete(id)
    if (listening) return
    listening = true
    api.sessions.onChanged((next) => (all.value = keepSame(all.value, next)))
    api.sessions.onEvent(onEvent)
  }

  /** After another device lost track: its list, and each chat loaded here, read anew. */
  async function reload(): Promise<void> {
    await load()
    for (const [id, chat] of chats) {
      if (!chat.loaded) continue
      try {
        const detail = await api.sessions.open(id)
        fill(id, chat, detail)
      } catch {
        chats.delete(id)
        if (activeId.value === id) activeId.value = null
      }
    }
  }

  /** What the device answered for a chat is all of it: text that came before the answer is in there. */
  function fill(id: string, chat: SessionChat, detail: { items: ChatItem[]; older?: number; runtime: SessionRuntime }): void {
    dropDeltas(id)
    chat.items = listOf(detail.items)
    chat.index = new Map(detail.items.map((item, i) => [item.id, i]))
    chat.older = detail.older ?? 0
    runtimes.set(id, detail.runtime)
  }

  /** Streamed text not taken in yet (`DELTA_MS`), in the order it came. */
  let deltas: { sessionId: string; itemId: string; field: 'text' | 'output'; text: string }[] = []
  let deltaTimer: ReturnType<typeof setTimeout> | undefined
  let deltasAt = -Infinity

  function takeDelta(event: Extract<SessionEvent, { type: 'delta' }>): void {
    const last = deltas.at(-1)
    if (last && last.itemId === event.itemId && last.sessionId === event.sessionId && last.field === event.field) last.text += event.text
    else deltas.push({ sessionId: event.sessionId, itemId: event.itemId, field: event.field, text: event.text })
    if (deltaTimer !== undefined) return
    // The first piece shows at once, those right after it together.
    const wait = DELTA_MS - (performance.now() - deltasAt)
    if (wait <= 0) flushDeltas()
    else deltaTimer = setTimeout(flushDeltas, wait)
  }

  function flushDeltas(): void {
    clearTimeout(deltaTimer)
    deltaTimer = undefined
    if (!deltas.length) return
    deltasAt = performance.now()
    const list = deltas
    deltas = []
    for (const delta of list) {
      const chat = chats.get(delta.sessionId)
      const at = chat?.index.get(delta.itemId)
      if (!chat?.loaded || at === undefined) continue
      let item = chat.items[at]!
      const text = delta.field === 'text'
      if (text ? item.kind !== 'assistant' && item.kind !== 'thinking' : item.kind !== 'tool') continue
      // It grows after all: followed from now on.
      if (!isReactive(item)) chat.items[at] = item = shallowReactive(item)
      if (item.kind === 'tool') item.output = (item.output ?? '') + delta.text
      else if (item.kind === 'assistant' || item.kind === 'thinking') {
        if (!item.text.trim() && delta.text.trim()) chat.textShown++
        item.text += delta.text
      }
    }
  }

  function dropDeltas(id: string): void {
    deltas = deltas.filter((delta) => delta.sessionId !== id)
  }

  function onEvent(event: SessionEvent): void {
    // What else happens to a chat happens after the text that came before it.
    if (event.type !== 'delta') flushDeltas()
    if (event.type === 'runtime') {
      runtimes.set(event.sessionId, event.runtime)
      return
    }
    const chat = chats.get(event.sessionId)
    if (!chat?.loaded) return
    switch (event.type) {
      case 'item': {
        const at = chat.index.get(event.item.id)
        if (at === undefined) {
          chat.index.set(event.item.id, chat.items.length)
          chat.items.push(followed(event.item))
        } else {
          chat.items[at] = followed(event.item)
        }
        break
      }
      case 'delta':
        takeDelta(event)
        break
      case 'truncated': {
        // `length` counts all of the chat's items, also the older ones not here.
        const keep = event.length - chat.older
        if (keep < 0) chat.older = event.length
        for (const item of chat.items.splice(Math.max(0, keep))) chat.index.delete(item.id)
        break
      }
    }
  }

  async function open(id: string): Promise<void> {
    // A chat in another window shows there: its own window, or (from a chat's own window) the main window.
    if (elsewhere(id)) return useChatWindowsStore().show(id)
    shown.show(device)
    const before = activeId.value
    activeId.value = id
    const loaded = chats.get(id)
    if (loaded?.loaded) {
      // The newest last: the ones looked at least go first (`keepFew`).
      chats.delete(id)
      chats.set(id, loaded)
      // Opened before: its CLI may have gone on outside Nexa since; what came arrives as events.
      void sync(id).catch((error) => console.warn('[sessions] sync failed', error))
      return
    }
    const chat: SessionChat = shallowReactive({ items: listOf([]), index: new Map(), loaded: false, textShown: 0, older: 0, loadingOlder: false })
    chats.set(id, chat)
    keepFew()
    try {
      const detail = await api.sessions.open(id)
      fill(id, chat, detail)
      chat.loaded = true
    } catch (error) {
      chats.delete(id)
      // Not left on screen empty, where nothing sent would ever show (its events go to loaded chats
      // only): back to the chat before, or to the start page. Unless another one was opened meanwhile.
      if (activeId.value === id) activeId.value = before && before !== id && chats.get(before)?.loaded ? before : null
      throw error
    }
  }

  /** The items before the first one here of another device's long chat, about as many as came when it opened. */
  async function loadOlder(id: string): Promise<void> {
    const chat = chats.get(id)
    const first = chat?.items[0]
    if (!device || !chat?.loaded || !chat.older || chat.loadingOlder || !first) return
    chat.loadingOlder = true
    try {
      const page = (await window.api.remote.invoke(device, SESSIONS_OLDER, [id, first.id])) as RemoteItems
      // Read anew meanwhile (`reload`), or the first one changed: what came doesn't fit before it.
      if (chats.get(id) !== chat || chat.items[0]?.id !== first.id) return
      const items = [...page.items.filter((item) => !chat.index.has(item.id)).map(followed), ...chat.items]
      chat.items = shallowReactive(items)
      chat.index = new Map(items.map((item, i) => [item.id, i]))
      chat.older = page.older
    } finally {
      chat.loadingOlder = false
    }
  }

  /** Only the chats looked at last stay loaded (`REMOTE_CHATS_KEPT`, `LOCAL_CHATS_KEPT`). */
  function keepFew(): void {
    const kept = device ? REMOTE_CHATS_KEPT : LOCAL_CHATS_KEPT
    for (const id of [...chats.keys()]) {
      if (chats.size <= kept) return
      if (id !== activeId.value) chats.delete(id)
    }
  }

  /**
   * Takes into a loaded chat what its CLI conversation gained outside Nexa; the items come as events.
   * The number of items taken.
   */
  async function sync(id: string): Promise<number> {
    return chats.get(id)?.loaded ? api.sessions.sync(id) : 0
  }

  /** „Am Reset fortsetzen“ for a chat at its limit, or not (any more): it goes on by itself then. */
  async function resumeAtReset(id: string, on: boolean): Promise<void> {
    await api.sessions.resumeAtReset(id, on)
  }

  /** „Weiter mit …“ for a chat at its limit: on with another account and the continue prompt. */
  async function continueWith(id: string, accountId: string): Promise<void> {
    await api.sessions.continueWith(id, accountId)
  }

  function close(): void {
    activeId.value = null
  }

  async function create(input: SessionCreateInput): Promise<SessionMeta> {
    const meta = await api.sessions.create({ ...input })
    if (!all.value.some((m) => m.id === meta.id)) all.value = [meta, ...all.value]
    await open(meta.id)
    return meta
  }

  /** A new chat that goes on from where this one is now; it opens. */
  async function fork(id: string): Promise<SessionMeta> {
    const meta = await api.sessions.fork(id)
    if (!all.value.some((m) => m.id === meta.id)) all.value = [meta, ...all.value]
    await open(meta.id)
    return meta
  }

  /** Empties the chat's context; it stays where it is, with a notice in its history. */
  async function clear(id: string): Promise<void> {
    const meta = await api.sessions.clear(id)
    const at = all.value.findIndex((m) => m.id === id)
    if (at >= 0) all.value[at] = meta
  }

  /** Pictures are files of this device: another one gets them first and keeps them with its own. */
  async function imagesFor(images: readonly string[] | undefined): Promise<string[] | undefined> {
    if (!images?.length) return undefined
    if (!device) return [...images]
    return Promise.all(images.map((path) => window.api.remote.uploadImage(device, path)))
  }

  async function send(id: string, input: SendInput): Promise<void> {
    await api.sessions.send(id, { text: input.text, images: await imagesFor(input.images) })
  }

  /** A prompt of the chat sent anew, changed: what came after it goes. */
  async function edit(id: string, itemId: string, input: SendInput): Promise<void> {
    await api.sessions.edit(id, itemId, { text: input.text, images: await imagesFor(input.images) })
  }

  async function update(id: string, patch: SessionUpdateInput): Promise<void> {
    if (patch.pinned !== undefined) useUiStore().forgetPinned(chatKey(device, id))
    const send = kept ? kept.keepChat(id, patch) : patch
    if (!Object.keys(send).length) return
    const meta = await api.sessions.update(id, { ...send })
    const at = all.value.findIndex((m) => m.id === id)
    if (at >= 0) all.value[at] = meta
  }

  async function move(id: string, target: SessionMoveInput): Promise<SessionMeta> {
    const meta = await api.sessions.move(id, { ...target })
    const at = all.value.findIndex((m) => m.id === id)
    if (at >= 0) all.value[at] = meta
    return meta
  }

  async function respond(id: string, itemId: string, response: InteractionResponse): Promise<void> {
    await api.sessions.respond(id, itemId, JSON.parse(JSON.stringify(response)) as InteractionResponse)
  }

  /** Out of every list at once, for the seconds in which deleting can be undone; the shown chat closes. */
  function hide(ids: readonly string[]): void {
    for (const id of ids) hidden.add(id)
    if (activeId.value && hidden.has(activeId.value)) activeId.value = null
  }

  function unhide(ids: readonly string[]): void {
    for (const id of ids) hidden.delete(id)
  }

  /** Deletes chats for good, with their CLIs' conversations if the settings say so (see SessionService.remove). */
  async function remove(ids: readonly string[]): Promise<SessionRemoveResult> {
    try {
      const result = await api.sessions.remove([...ids])
      forget(result.removed)
      return result
    } finally {
      unhide(ids)
    }
  }

  /** What the window keeps of chats the main process no longer has (deleted, also with their project). */
  function forget(ids: readonly string[]): void {
    const gone = new Set(ids)
    all.value = all.value.filter((m) => !gone.has(m.id))
    kept?.drop('sessions', ids)
    for (const id of gone) {
      chats.delete(id)
      runtimes.delete(id)
    }
    if (activeId.value && gone.has(activeId.value)) activeId.value = null
  }

  /**
   * Lets go of a chat's items in this window (it went into a window of its own). A long chat held twice,
   * with every event applied in both windows, cost the memory and the pauses of both; opened here again,
   * it loads as it is then.
   */
  function unload(id: string): void {
    if (id !== activeId.value) chats.delete(id)
  }

  return {
    device,
    all,
    metas,
    hidden,
    runtimes,
    chats,
    activeId,
    unread,
    active,
    activeChat,
    activeRuntime,
    runtime,
    get,
    byProject,
    cwdOf,
    load,
    reload,
    open,
    loadOlder,
    sync,
    resumeAtReset,
    continueWith,
    close,
    create,
    fork,
    clear,
    send,
    edit,
    update,
    move,
    respond,
    hide,
    unhide,
    remove,
    forget,
    unload,
    interrupt: (id: string) => api.sessions.interrupt(id),
    withdrawQueued,
    stop: (id: string) => api.sessions.stop(id),
    restart: (id: string) => api.sessions.restart(id),
  }
})
