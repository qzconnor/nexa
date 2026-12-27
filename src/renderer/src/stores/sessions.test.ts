import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatItem, SessionEvent } from '@shared/chat'
import { IpcEvent, IpcInvoke } from '@shared/ipc'
import { SESSIONS_OLDER, type RemoteBroadcast } from '@shared/remote'
import type { SessionMeta } from '@shared/types'
import { nextTick, watch } from 'vue'
import { useAppStore } from './app'

vi.mock('./devices', () => ({ useDevicesStore: () => ({ devices: [], can: () => true }) }))
// No chat is in a window of its own.
vi.mock('./chat-windows', () => ({ useChatWindowsStore: () => ({ elsewhere: () => false, show: () => {} }) }))

function meta(id: string, more: Partial<SessionMeta> = {}): SessionMeta {
  return { id, projectId: 'p', title: id, titleSource: 'auto', provider: 'claude', model: '', effort: '', permissionMode: 'ask', createdAt: 0, updatedAt: 0, cli: {}, ...more }
}
const user = (id: string): ChatItem => ({ kind: 'user', id, ts: 1, provider: 'claude', text: id })
const idle = { status: 'idle', connected: false } as const

/** Events of other devices, as Remote Control hands them to the window. */
let remoteEvents: (instance: string, events: RemoteBroadcast[]) => void = () => {}
/** An event of this device's chats. */
let localEvent: (event: SessionEvent) => void = () => {}

const api = {
  remote: {
    invoke: vi.fn(async (_instance: string, _ch: string, _args: unknown[]): Promise<unknown> => null),
    onEvents: (cb: typeof remoteEvents) => {
      remoteEvents = cb
      return () => {}
    },
    onResync: () => () => {},
  },
  sessions: {
    list: vi.fn(async () => [meta('s1')]),
    runtimes: vi.fn(async () => ({})),
    open: vi.fn(async (id: string) => ({ meta: meta(id), items: [user('u1')], runtime: idle })),
    seen: vi.fn(async (_id: string) => {}),
    sync: vi.fn(async (_id: string) => 0),
    onChanged: () => () => {},
    onEvent: (cb: (event: SessionEvent) => void) => {
      localEvent = cb
      return () => {}
    },
  },
}

beforeEach(() => {
  vi.stubGlobal('window', { api })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('unread chats', () => {
  async function opened() {
    const { useSessionsStore } = await import('./sessions')
    const sessions = useSessionsStore(null)
    await sessions.load()
    await sessions.open('s1')
    return sessions
  }

  it('are those the device says no window has shown since their turn ended, but the one on screen', async () => {
    const sessions = await opened()
    sessions.all = [meta('s1', { finishedAt: 5 }), meta('s2', { finishedAt: 5, seenAt: 2 }), meta('s3', { finishedAt: 5, seenAt: 5 })]
    await nextTick()
    expect([...sessions.unread]).toEqual(['s2'])
    // The chat on screen in a window in front is read: the device hears so, once per finished turn.
    expect(api.sessions.seen.mock.calls).toEqual([['s1']])
    sessions.all = [meta('s1', { finishedAt: 5, title: 'umbenannt' }), meta('s2', { finishedAt: 5, seenAt: 2 })]
    await nextTick()
    expect(api.sessions.seen).toHaveBeenCalledTimes(1)
  })

  it('stay unread while the window is in the background, until it comes to the front', async () => {
    const sessions = await opened()
    const app = useAppStore()
    app.windowState.focused = false
    sessions.all = [meta('s1', { finishedAt: 5 })]
    await nextTick()
    expect(api.sessions.seen).not.toHaveBeenCalled()
    app.windowState.focused = true
    await nextTick()
    expect(api.sessions.seen).toHaveBeenCalledWith('s1')
  })
})

describe('a chat that fails to open', () => {
  async function store() {
    const { useSessionsStore } = await import('./sessions')
    const sessions = useSessionsStore(null)
    api.sessions.list.mockResolvedValueOnce([meta('s1'), meta('s2')])
    await sessions.load()
    return sessions
  }

  it('leaves the chat on screen before it', async () => {
    const sessions = await store()
    await sessions.open('s1')
    api.sessions.open.mockRejectedValueOnce(new Error('kaputt'))
    await expect(sessions.open('s2')).rejects.toThrow('kaputt')
    expect(sessions.activeId).toBe('s1')
    expect(sessions.chats.has('s2')).toBe(false)
  })

  it('leaves the start page without one before it', async () => {
    const sessions = await store()
    api.sessions.open.mockRejectedValueOnce(new Error('kaputt'))
    await expect(sessions.open('s2')).rejects.toThrow('kaputt')
    expect(sessions.activeId).toBeNull()
  })
})

describe('a chat that went into a window of its own', () => {
  it('is let go of here, unless it is the one on screen, and loads anew when opened again', async () => {
    const { useSessionsStore } = await import('./sessions')
    const sessions = useSessionsStore(null)
    api.sessions.list.mockResolvedValueOnce([meta('s1'), meta('s2')])
    await sessions.load()
    await sessions.open('s1')
    await sessions.open('s2')
    sessions.unload('s2')
    expect(sessions.chats.has('s2')).toBe(true)
    sessions.unload('s1')
    expect(sessions.chats.has('s1')).toBe(false)
    await sessions.open('s1')
    expect(api.sessions.open).toHaveBeenLastCalledWith('s1')
    expect(sessions.chats.get('s1')?.loaded).toBe(true)
  })
})

describe('a long chat of another device', () => {
  /** The chat `r1` there: 5 items, of which the newest 2 come when it opens. */
  async function openRemote() {
    api.remote.invoke.mockImplementation(async (_instance, ch, args) => {
      switch (ch) {
        case IpcInvoke.sessionsList:
          return [meta('r1')]
        case IpcInvoke.sessionsRuntimes:
          return {}
        case IpcInvoke.sessionsOpen:
          return { meta: meta('r1'), items: [user('u3'), user('u4')], runtime: idle, older: 3 }
        case SESSIONS_OLDER:
          return args[1] === 'u3' ? { items: [user('u1'), user('u2')], older: 1 } : { items: [user('u0')], older: 0 }
        default:
          return null
      }
    })
    const { useSessionsStore } = await import('./sessions')
    const sessions = useSessionsStore('dev1')
    await sessions.load()
    await sessions.open('r1')
    return sessions
  }
  const ids = (items: ChatItem[]) => items.map((item) => item.id)
  const fire = (event: SessionEvent) => remoteEvents('dev1', [{ ch: IpcEvent.sessionEvent, args: [event] }])

  it('gets the items before the ones it has as asked, until there are none', async () => {
    const sessions = await openRemote()
    const chat = sessions.chats.get('r1')!
    expect(chat).toMatchObject({ older: 3, loadingOlder: false })

    const loading = sessions.loadOlder('r1')
    expect(chat.loadingOlder).toBe(true)
    // Asked twice at once, it goes once.
    void sessions.loadOlder('r1')
    await loading
    expect(ids(chat.items)).toEqual(['u1', 'u2', 'u3', 'u4'])
    expect(chat.index.get('u3')).toBe(2)
    expect(chat).toMatchObject({ older: 1, loadingOlder: false })

    await sessions.loadOlder('r1')
    expect(ids(chat.items)).toEqual(['u0', 'u1', 'u2', 'u3', 'u4'])
    await sessions.loadOlder('r1')
    expect(api.remote.invoke.mock.calls.filter((c) => c[1] === SESSIONS_OLDER).map((c) => c[2])).toEqual([
      ['r1', 'u3'],
      ['r1', 'u1'],
    ])
  })

  it('counts the items not here when the chat there is cut', async () => {
    const sessions = await openRemote()
    const chat = sessions.chats.get('r1')!
    fire({ type: 'item', sessionId: 'r1', item: user('u5') })
    expect(ids(chat.items)).toEqual(['u3', 'u4', 'u5'])
    // A prompt edited there: the chat keeps its first 4 of all 6, 3 of them not here.
    fire({ type: 'truncated', sessionId: 'r1', length: 4 })
    expect(ids(chat.items)).toEqual(['u3'])
    expect(chat.older).toBe(3)
    // Cut before what is here: none of it stays.
    fire({ type: 'truncated', sessionId: 'r1', length: 2 })
    expect(chat.items).toEqual([])
    expect(chat.older).toBe(2)
  })

  it('never asks for this device’s own chats: they come whole', async () => {
    const { useSessionsStore } = await import('./sessions')
    const sessions = useSessionsStore(null)
    await sessions.load()
    await sessions.open('s1')
    expect(sessions.chats.get('s1')).toMatchObject({ older: 0 })
    await sessions.loadOlder('s1')
    expect(api.remote.invoke).not.toHaveBeenCalled()
  })
})

describe('text that streams', () => {
  const answer = (text: string, streaming = true): ChatItem => ({ kind: 'assistant', id: 'a1', ts: 1, provider: 'claude', text, streaming }) as ChatItem
  const delta = (text: string, itemId = 'a1', field: 'text' | 'output' = 'text') => localEvent({ type: 'delta', sessionId: 's1', itemId, field, text })

  async function streaming() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const { useSessionsStore } = await import('./sessions')
    const sessions = useSessionsStore(null)
    await sessions.load()
    await sessions.open('s1')
    const chat = sessions.chats.get('s1')!
    const text = () => (chat.items.find((i) => i.id === 'a1') as { text: string } | undefined)?.text
    return { sessions, chat, text }
  }
  afterEach(() => void vi.useRealTimers())

  it('shows its first piece at once and those right after it together', async () => {
    const { chat, text } = await streaming()
    localEvent({ type: 'item', sessionId: 's1', item: answer('') })
    const seen: (string | undefined)[] = []
    const stop = watch(text, (now) => seen.push(now), { flush: 'sync' })
    delta('Ei')
    expect(text()).toBe('Ei')
    delta('n ')
    delta('Satz')
    expect(text()).toBe('Ei')
    vi.advanceTimersByTime(100)
    expect(text()).toBe('Ein Satz')
    // Followed by Vue, each time once; the first words counted once.
    expect(seen).toEqual(['Ei', 'Ein Satz'])
    expect(chat.textShown).toBe(1)
    stop()
  })

  it('comes before whatever else happens to the chat', async () => {
    const { chat, text } = await streaming()
    localEvent({ type: 'item', sessionId: 's1', item: answer('') })
    delta('a')
    delta('b')
    localEvent({ type: 'runtime', sessionId: 's1', runtime: idle })
    expect(text()).toBe('ab')
    delta('c')
    localEvent({ type: 'item', sessionId: 's1', item: answer('abc!', false) })
    vi.advanceTimersByTime(100)
    expect(text()).toBe('abc!')
    delta('weg')
    localEvent({ type: 'truncated', sessionId: 's1', length: 1 })
    vi.advanceTimersByTime(100)
    expect(chat.items.map((i) => i.id)).toEqual(['u1'])
  })

  it('is not added again to a chat read anew, whose items have it', async () => {
    const { sessions, chat, text } = await streaming()
    localEvent({ type: 'item', sessionId: 's1', item: answer('') })
    delta('a')
    api.sessions.open.mockImplementationOnce(async (id: string) => {
      delta('b')
      return { meta: meta(id), items: [user('u1'), answer('ab')], runtime: idle } as never
    })
    await sessions.reload()
    vi.advanceTimersByTime(100)
    expect(text()).toBe('ab')
    // It goes on: followed also when it came with the chat.
    const seen: (string | undefined)[] = []
    const stop = watch(text, (now) => seen.push(now), { flush: 'sync' })
    delta('c')
    vi.advanceTimersByTime(100)
    expect(seen).toEqual(['abc'])
    stop()
    expect(chat.items).toHaveLength(2)
  })

  it('reaches the output of a tool that came as done', async () => {
    const { chat } = await streaming()
    localEvent({ type: 'item', sessionId: 's1', item: { kind: 'tool', id: 't1', ts: 1, startedAt: 1, tool: 'bash', title: 'Bash', status: 'done' } as never })
    const output = () => (chat.items.find((i) => i.id === 't1') as { output?: string }).output
    const seen: (string | undefined)[] = []
    const stop = watch(output, (now) => seen.push(now), { flush: 'sync' })
    delta('eins', 't1', 'output')
    vi.advanceTimersByTime(100)
    delta('zwei', 't1', 'output')
    vi.advanceTimersByTime(100)
    expect(seen.at(-1)).toBe('einszwei')
    stop()
  })
})

describe('chats looked at one after the other', () => {
  it('stay loaded up to a number, the ones not looked at for longest go', async () => {
    const { useSessionsStore } = await import('./sessions')
    const sessions = useSessionsStore(null)
    const ids = Array.from({ length: 12 }, (_, i) => `c${i}`)
    api.sessions.list.mockResolvedValueOnce(ids.map((id) => meta(id)))
    await sessions.load()
    for (const id of ids.slice(0, 10)) await sessions.open(id)
    // Looked at again: it stays, the next oldest goes in its place.
    await sessions.open('c0')
    await sessions.open('c10')
    await sessions.open('c11')
    expect([...sessions.chats.keys()]).toEqual(['c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c0', 'c10', 'c11'])
  })
})
