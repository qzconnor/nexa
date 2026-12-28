import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONTINUE_PROMPT, defaultSettings } from '@shared/defaults'
import type { AppSettings, SessionMeta } from '@shared/types'
import { isUnread, type ChatItem, type InteractionItem, type SessionEvent, type SessionRuntime, type ToolItem } from '@shared/chat'
import type { WorktreeOptions } from '@shared/files'
import { antigravityPaths, claudeProjectKey, codexPaths } from '../accounts/cli-files'
import { memoryLabel } from '../accounts/claude-merge'
import { inFolder } from '@shared/folders'
import type { AgentProvider, AgentRun, RunInput, RunOptions, RunSink } from '../providers/provider'
import { conversationFile, readSteps, USER_STEP } from '../providers/antigravity/antigravity-conversations'
import { writeConversation } from '../providers/antigravity/conversation-fixture'
import { Checkpoints } from '../files/checkpoints'
import { SessionService, type WorktreeGit } from './session-service'
import { TeamReports } from './team-reports'

const CWD = 'F:\\Projekte\\demo'
const GONE = '2f2591e1-0000-4000-8000-000000000001'
const STAYS = '2f2591e1-0000-4000-8000-000000000002'
const THREAD = '019a1b2c-3d4e-7f00-8000-00000000abcd'

let root: string
let dataDir: string
let claudeA: string
let claudeB: string
let codexA: string
/** The data folder of Antigravity CLI the chats run with. */
let agyA: string
let settings: AppSettings
let trashed: string[]
let service: SessionService | null
/** The folder of project p1, where the chats' commands run. */
let projectPath: string
/** What the CLI's server gives as a conversation's chat (`ProviderService.history`). */
let readHistory: (accountId: string, sessionId: string, since?: number) => Promise<ChatItem[] | null>
/** Where else the CLI says a conversation is open (`ProviderService.openElsewhere`). */
let elsewhere: string | null
/** Projects made by the service (a worktree outside every project). */
let madeProjects: { id: string; path: string }[]
/** The accounts' limits (`ProviderService.usage`). */
let usage: { accountId: string; windows: { usedPercent: number; resetsAt?: number }[] }[]

async function put(path: string, text = 'x'): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, text)
}

const exists = (path: string) => stat(path).then(() => true, () => false)

function meta(id: string, patch: Partial<SessionMeta>): SessionMeta {
  return {
    id,
    projectId: 'p1',
    title: id,
    titleSource: 'user',
    provider: 'claude',
    model: '',
    effort: '',
    permissionMode: 'ask',
    createdAt: 1,
    updatedAt: 1,
    cli: {},
    ...patch,
  }
}

/** A Claude Code session in a config folder: transcript, subagents next to it, rewind snapshots. */
async function claudeSession(configDir: string, sessionId: string): Promise<void> {
  const project = join(configDir, 'projects', claudeProjectKey(CWD))
  await put(join(project, `${sessionId}.jsonl`), '12345')
  await put(join(project, sessionId, 'subagents', 'agent-1.jsonl'), '123')
  await put(join(configDir, 'file-history', sessionId, 'abc@v1'), '1')
}

async function start(metas: SessionMeta[], provider: Partial<AgentProvider> = {}, git: WorktreeGit | null = null, checkpoints: Checkpoints | null = null): Promise<SessionService> {
  await put(join(dataDir, 'sessions.json'), JSON.stringify({ sessions: metas }))
  const accounts = {
    list: () => [
      { id: 'claude-a', provider: 'claude' },
      { id: 'claude-b', provider: 'claude' },
      { id: 'codex-a', provider: 'codex' },
    ],
    claudePaths: (id: string) => ({ configDir: id === 'claude-a' ? claudeA : claudeB }),
    codexPaths: () => codexPaths(codexA),
    antigravityPaths: () => antigravityPaths(agyA),
    has: (id: string) => ['claude-a', 'claude-b', 'codex-a'].includes(id),
    resolve: () => 'claude-a',
    get: () => ({ id: 'claude-a', kind: 'system' }),
    env: () => ({ accountId: 'claude-a', set: {}, unset: [] }),
    extraArgs: () => [],
  }
  const projects = {
    get: (id: string) => (id === 'p1' ? { id, path: projectPath } : (madeProjects.find((p) => p.id === id) ?? undefined)),
    containing: (path: string) => (inFolder(path, projectPath) ? { id: 'p1', path: projectPath } : undefined),
    create: async ({ path }: { path: string }) => {
      const project = { id: `p${madeProjects.length + 2}`, path }
      madeProjects.push(project)
      return project
    },
    touch: async () => {},
    promptsFor: async () => [],
    setMcpEnabled: async () => {},
  }
  const providers = {
    isReady: () => true,
    defaultAccount: () => 'claude-a',
    get: () => provider,
    setUsage: () => {},
    usage: () => usage,
    history: (_id: string, accountId: string, sessionId: string, since?: number) => readHistory(accountId, sessionId, since),
    openElsewhere: async () => elsewhere,
    switchesMcpItself: () => !!provider.setMcpEnabled,
    setMcpEnabled: (_id: string, accountId: string, cwd: string, name: string, enabled: boolean) => provider.setMcpEnabled!({ accountId, set: {}, unset: [], accessToken: null }, cwd, name, enabled),
  }
  const mcp = { revoke: vi.fn(), running: false }
  service = new SessionService(
    dataDir,
    projects as never,
    providers as never,
    accounts as never,
    mcp as never,
    () => settings,
    () => ({}) as never,
    async (path) => {
      trashed.push(path)
      await rm(path, { recursive: true })
    },
    git,
    checkpoints,
  )
  return service
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nexa-remove-'))
  dataDir = join(root, 'data')
  claudeA = join(root, 'claude-a')
  claudeB = join(root, 'claude-b')
  codexA = join(root, 'codex-a')
  agyA = join(root, 'agy-a')
  settings = defaultSettings()
  trashed = []
  service = null
  projectPath = CWD
  readHistory = async () => null
  elsewhere = null
  madeProjects = []
  usage = []
})

afterEach(async () => {
  await service?.dispose()
  await rm(root, { recursive: true, force: true })
})

describe('SessionService.remove', () => {
  it('takes the CLIs’ conversations along, from every account that has a copy', async () => {
    await claudeSession(claudeA, GONE)
    await claudeSession(claudeB, GONE)
    const rollout = join(codexA, 'sessions', '2026', '11', '23', `rollout-2026-11-23T10-00-00-${THREAD}.jsonl`)
    await put(rollout, '1234567890')
    const sessions = await start([
      meta('chat', { cli: { claude: { sessionId: GONE, seenItems: 0, configDir: claudeA }, codex: { sessionId: THREAD, seenItems: 0 } } }),
    ])

    const result = await sessions.remove(['chat', 'unknown'])

    expect(result).toMatchObject({ removed: ['chat'], trashed: 7, bytes: 2 * 9 + 10, openElsewhere: [], failed: 0 })
    expect(await exists(rollout)).toBe(false)
    // The project folders left empty go too.
    expect(await exists(join(claudeB, 'projects', claudeProjectKey(CWD)))).toBe(false)
    expect(await exists(join(claudeA, 'projects', claudeProjectKey(CWD)))).toBe(false)
    expect(sessions.list()).toEqual([])
  })

  it('leaves conversations another chat goes on with', async () => {
    await claudeSession(claudeA, GONE)
    await claudeSession(claudeA, STAYS)
    const sessions = await start([
      // Forked from `source` without having run: GONE is still the source's conversation.
      meta('fork', { cli: { claude: { sessionId: STAYS, seenItems: 0, fork: { at: 'm1' } } } }),
      meta('source', { cli: { claude: { sessionId: STAYS, seenItems: 0 } } }),
      meta('twin', { cli: { claude: { sessionId: GONE, seenItems: 0 } } }),
      meta('other', { cli: { claude: { sessionId: GONE, seenItems: 0 } } }),
      meta('third', { cli: { claude: { sessionId: GONE, seenItems: 0 } } }),
    ])

    expect(await sessions.remove(['fork', 'twin'])).toMatchObject({ removed: ['fork', 'twin'], trashed: 0 })
    expect(trashed).toEqual([])
    // The last chats of a conversation at once: its files go, once.
    expect(await sessions.remove(['source', 'other', 'third', 'source'])).toMatchObject({ removed: ['source', 'other', 'third'], trashed: 6 })
    expect(new Set(trashed).size).toBe(6)
  })

  it('keeps a session Claude Code has open outside Nexa', async () => {
    await claudeSession(claudeA, GONE)
    await put(join(claudeA, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: GONE, entrypoint: 'cli' }))
    const sessions = await start([meta('chat', { cli: { claude: { sessionId: GONE, seenItems: 0 } } })])

    expect(await sessions.remove(['chat'])).toMatchObject({ removed: ['chat'], trashed: 0, openElsewhere: ['chat'] })
    expect(await exists(join(claudeA, 'projects', claudeProjectKey(CWD), `${GONE}.jsonl`))).toBe(true)
  })

  it('keeps a Codex thread another Codex has open', async () => {
    const rollout = join(codexA, 'sessions', '2026', '11', '23', `rollout-2026-11-23T10-00-00-${THREAD}.jsonl`)
    await put(rollout, '1')
    elsewhere = 'Codex außerhalb von Nexa'
    const sessions = await start([meta('chat', { cli: { codex: { sessionId: THREAD, seenItems: 0 } } })])

    expect(await sessions.remove(['chat'])).toMatchObject({ removed: ['chat'], trashed: 0, openElsewhere: ['chat'] })
    expect(await exists(rollout)).toBe(true)
  })

  it('deletes only Nexa’s history when the setting is off', async () => {
    settings.chat.deleteCliConversations = false
    await claudeSession(claudeA, GONE)
    const sessions = await start([meta('chat', { cli: { claude: { sessionId: GONE, seenItems: 0 } } })])

    expect(await sessions.remove(['chat'])).toMatchObject({ removed: ['chat'], trashed: 0 })
    expect(trashed).toEqual([])
  })

  it('counts a file the recycle bin refuses', async () => {
    await claudeSession(claudeA, GONE)
    const sessions = await start([meta('chat', { cli: { claude: { sessionId: GONE, seenItems: 0 } } })])
    ;(sessions as unknown as { trash: (path: string) => Promise<void> }).trash = async () => {
      throw new Error('Zugriff verweigert')
    }

    expect(await sessions.remove(['chat'])).toMatchObject({ removed: ['chat'], trashed: 0, failed: 3, error: 'Zugriff verweigert' })
  })
})

describe('SessionService.send while the agent works', () => {
  /** A CLI that takes what it is sent; the test reports for it through `sink`. */
  async function working(withdraw?: (id: string) => Promise<boolean>) {
    let sink: RunSink | null = null
    const sent: RunInput[] = []
    const run = { alive: true, send: async (input: RunInput) => void sent.push(input), withdraw, stop: async () => {} } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], {
      start: async (_options, s) => {
        sink = s
        return run
      },
    })
    let runtime: SessionRuntime | null = null
    sessions.on('event', (event: { type: string; runtime?: SessionRuntime }) => {
      if (event.type === 'runtime') runtime = event.runtime!
    })
    await sessions.send('chat', { text: 'erste' })
    sink!.cliSession(GONE)
    sink!.runtime({ status: 'running' })
    const texts = async () => ((await sessions.history('chat'))!.items as ChatItem[]).map((i) => (i.kind === 'user' ? i.text : i.kind))
    return { sessions, sink: () => sink!, sent, runtime: () => runtime!, texts }
  }

  it('waits below the chat until the CLI takes it up, then stands where it did', async () => {
    const { sessions, sink, sent, runtime, texts } = await working()
    await sessions.send('chat', { text: 'zweite' })

    expect(await texts()).toEqual(['erste'])
    expect(runtime().queued?.map((u) => u.text)).toEqual(['zweite'])
    expect(sent.map((s) => s.text)).toEqual(['erste', 'zweite'])

    sink().item({ kind: 'tool', id: 't1', ts: 1, provider: 'claude', tool: 'bash', name: 'Bash', title: 'Befehl', status: 'done', startedAt: 1 })
    sink().taken(sent[1]!.id)

    expect(await texts()).toEqual(['erste', 'tool', 'zweite'])
    expect(runtime()).not.toHaveProperty('queued')
  })

  it('keeps what the CLI never took up when it ends, and gives it to the CLI with the next prompt', async () => {
    const { sessions, sink, sent, runtime, texts } = await working()
    await sessions.send('chat', { text: 'zweite', images: ['C:\\bild.png'] })
    sink().exited()

    expect(await texts()).toEqual(['erste', 'zweite', 'notice'])
    const items = (await sessions.history('chat'))!.items as ChatItem[]
    expect(items[1]).toMatchObject({ kind: 'user', text: 'zweite', undelivered: true })
    expect(items[2]).toMatchObject({ kind: 'notice', text: 'Eine Nachricht kam nicht mehr bei Claude Code an' })
    expect(runtime()).toMatchObject({ status: 'idle' })
    expect(runtime()).not.toHaveProperty('queued')

    await sessions.send('chat', { text: 'dritte' })
    const last = sent.at(-1)!
    expect(last.text).toMatch(/^<nexa-undelivered>[\s\S]*From your user: zweite\n<\/nexa-undelivered>\n\ndritte$/)
    expect(last.images).toEqual(['C:\\bild.png'])
    expect(((await sessions.history('chat'))!.items as ChatItem[])[1]).not.toHaveProperty('undelivered')

    // Once it went, it doesn't go again.
    await sessions.send('chat', { text: 'vierte' })
    expect(sent.at(-1)!.text).not.toContain('nexa-undelivered')
  })

  it('gives the user’s waiting prompts back to change them, but not one the CLI took up', async () => {
    const tookUp = new Set<string>()
    const { sessions, sink, sent, runtime, texts } = await working(async (id) => !tookUp.has(id))
    await sessions.send('chat', { text: 'zweite' })
    await sessions.send('chat', { text: 'dritte', images: ['C:\\bild.png'] })
    await sessions.send('chat', { text: 'vierte' })
    tookUp.add(sent[3]!.id)

    const back = await sessions.withdrawQueued('chat')
    expect(back.map((u) => [u.text, u.images])).toEqual([
      ['zweite', undefined],
      ['dritte', ['C:\\bild.png']],
    ])
    expect(runtime().queued?.map((u) => u.text)).toEqual(['vierte'])
    // Taken back, they never were in the chat.
    sink().taken(sent[1]!.id)
    expect(await texts()).toEqual(['erste'])
  })

  it('puts a prompt the CLI let go into the chat, to go with the next prompt', async () => {
    const { sessions, sink, sent, runtime } = await working()
    await sessions.send('chat', { text: 'zweite' })
    sink().dropped!(sent[1]!.id)

    const items = (await sessions.history('chat'))!.items as ChatItem[]
    expect(items[1]).toMatchObject({ kind: 'user', text: 'zweite', undelivered: true })
    expect(items[2]).toMatchObject({ kind: 'notice', text: 'Eine Nachricht kam nicht bei Claude Code an' })
    expect(runtime()).not.toHaveProperty('queued')
  })
})

describe('SessionService when its CLI ends', () => {
  async function running() {
    let sink: RunSink | null = null
    const run = { alive: true, send: async () => {}, stop: async () => {} } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], {
      start: async (_options, s) => {
        sink = s
        return run
      },
    })
    let runtime: SessionRuntime | null = null
    sessions.on('event', (event: { type: string; runtime?: SessionRuntime }) => {
      if (event.type === 'runtime') runtime = event.runtime!
    })
    await sessions.send('chat', { text: 'erste' })
    sink!.runtime({ status: 'running' })
    const items = async () => (await sessions.history('chat'))!.items as ChatItem[]
    return { sessions, sink: sink!, items, runtime: () => runtime! }
  }

  const agent = (patch: Partial<ChatItem> = {}) =>
    ({ kind: 'agent', id: 'a1', ts: 1, provider: 'claude', agentType: 'Explore', description: 'Sucht', status: 'running', startedAt: 1, ...patch }) as ChatItem

  it('stops a CLI that came up only after the chat was stopped, and keeps the prompt for the next one', async () => {
    let up: ((run: AgentRun) => void) | null = null
    const stopped = vi.fn(async () => {})
    const sent: RunInput[] = []
    const run = { alive: true, send: async (input: RunInput) => void sent.push(input), stop: stopped } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], { start: () => new Promise<AgentRun>((resolve) => (up = resolve)) })

    const sending = sessions.send('chat', { text: 'erste' })
    await vi.waitFor(() => expect(up).not.toBeNull())
    const stopping = sessions.stop('chat')
    up!(run)
    await stopping
    await sending

    expect(stopped).toHaveBeenCalled()
    expect(sent).toEqual([])
    const items = (await sessions.history('chat'))!.items as ChatItem[]
    expect(items[0]).toMatchObject({ kind: 'user', text: 'erste', undelivered: true })
    expect(items[1]).toMatchObject({ kind: 'notice', text: 'Der Prompt kam nicht mehr bei Claude Code an' })
  })

  it('leaves nothing running or streaming, and keeps the text it cut off', async () => {
    const { sink, items, runtime } = await running()
    sink.item({ kind: 'assistant', id: 'm1', ts: 2, provider: 'claude', text: 'Halbe Antw', streaming: true })
    sink.item({ kind: 'tool', id: 't1', ts: 3, provider: 'claude', tool: 'bash', name: 'Bash', title: 'Befehl', status: 'running', startedAt: 3 })
    sink.item(agent({ activity: 'Liest' }))
    sink.item({ kind: 'interaction', id: 'i1', ts: 4, provider: 'claude', state: 'pending', request: { type: 'permission', toolName: 'Bash', title: 'Befehl', options: [] } })
    sink.exited()

    const after = await items()
    expect(after.find((i) => i.id === 'm1')).toMatchObject({ streaming: false, text: 'Halbe Antw' })
    expect(after.find((i) => i.id === 't1')).toMatchObject({ status: 'denied' })
    expect(after.find((i) => i.id === 'a1')).toMatchObject({ status: 'stopped', activity: undefined })
    expect(after.find((i) => i.id === 'i1')).toMatchObject({ state: 'cancelled' })

    // A line the ended CLI still wrote doesn't make the chat work again.
    sink.runtime({ status: 'running', turnStartedAt: 5 })
    expect(runtime()).toMatchObject({ status: 'idle' })

    await service!.dispose()
    expect(await readFile(join(dataDir, 'sessions', 'chat.jsonl'), 'utf8')).toContain('Halbe Antw')
  })

  it('writes a subagent’s steps to the transcript only with its next real change', async () => {
    const { sessions, sink, items } = await running()
    sink.item(agent())
    sink.item(agent({ activity: 'Liest a.ts', toolCount: 1 }))
    sink.item(agent({ activity: 'Liest b.ts', toolCount: 2 }))

    expect((await items()).find((i) => i.id === 'a1')).toMatchObject({ activity: 'Liest b.ts', toolCount: 2 })

    sink.item(agent({ status: 'done', result: 'Gefunden', toolCount: 2, endedAt: 9 }))
    await sessions.dispose()
    const lines = (await readFile(join(dataDir, 'sessions', 'chat.jsonl'), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as ChatItem)
      .filter((i) => i.id === 'a1')
    expect(lines.map((i) => i.kind === 'agent' && i.status)).toEqual(['running', 'done'])
  })
})

describe('SessionService read and unread', () => {
  it('keeps a finished turn unread until a window shows the chat, and lists it in the inbox meanwhile', async () => {
    let sink: RunSink | null = null
    const run = { alive: true, send: async () => {}, stop: async () => {} } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], {
      start: async (_options, s) => {
        sink = s
        return run
      },
    })
    const chat = () => sessions.list().find((m) => m.id === 'chat')!
    await sessions.send('chat', { text: 'erste' })
    sink!.cliSession(GONE)
    sink!.runtime({ status: 'running' })
    expect(isUnread(chat())).toBe(false)
    expect(sessions.inbox().map((e) => e.section)).toEqual(['running'])

    sink!.runtime({ status: 'idle' })
    expect(chat().finishedAt).toBeTypeOf('number')
    expect(isUnread(chat())).toBe(true)
    expect(sessions.inbox().map((e) => e.section)).toEqual(['unread'])

    sessions.seen('chat')
    expect(isUnread(chat())).toBe(false)
    expect(sessions.inbox()).toEqual([])
    // Seen again, nothing changes; an unknown chat is no error.
    const seenAt = chat().seenAt
    sessions.seen('chat')
    sessions.seen('gone')
    expect(chat().seenAt).toBe(seenAt)
  })
})

describe('SessionService tags', () => {
  it('keeps the tags cleaned and each once, and none for an empty list', async () => {
    const sessions = await start([meta('chat', {})])
    expect((await sessions.update('chat', { tags: ['#Bug', 'bug', ' ', 'Release'] })).tags).toEqual(['Bug', 'Release'])
    // Something else changes, the tags stay.
    expect((await sessions.update('chat', { pinned: true })).tags).toEqual(['Bug', 'Release'])
    expect(await sessions.update('chat', { tags: [] })).not.toHaveProperty('tags')
  })
})

describe('SessionService with the context of an MCP app', () => {
  it('sends what a page wants the agent to know once, with the next prompt', async () => {
    const app = { id: 'app', ts: 1, provider: 'claude', kind: 'tool', tool: 'mcp', name: 'map', title: '', status: 'done', startedAt: 1, app: { server: 's', tool: 'map', resourceUri: 'ui://map' } }
    await put(join(dataDir, 'sessions', 'chat.jsonl'), `${JSON.stringify(app)}\n`)
    const sent: string[] = []
    const run = { alive: true, send: async (input: RunInput) => void sent.push(input.text), stop: async () => {} }
    const sessions = await start([meta('chat', {})], { start: async () => run as unknown as AgentRun })

    await sessions.setMcpAppContext('chat', 'app', 'Vorher-Stand')
    await sessions.setMcpAppContext('chat', 'app', 'Köln ist gewählt')
    await sessions.send('chat', { text: 'erste' })
    await sessions.send('chat', { text: 'zweite' })
    await sessions.setMcpAppContext('chat', 'app', 'weg')
    await sessions.setMcpAppContext('chat', 'app', null)
    await sessions.send('chat', { text: 'dritte' })

    expect(sent[0]).toContain('<nexa-app-context>')
    expect(sent[0]).toContain('“map”')
    expect(sent[0]).toContain('Köln ist gewählt')
    expect(sent[0]).not.toContain('Vorher-Stand')
    expect(sent[0]).toMatch(/erste$/)
    expect(sent.map((text) => text.includes('<nexa-app-context>'))).toEqual([true, false, false])
    await expect(sessions.setMcpAppContext('chat', 'gone', 'x')).rejects.toThrow('keine Oberfläche')
  })
})

describe('SessionService.editedBy', () => {
  it('finds the chats whose tools wrote a file, the latest write first', async () => {
    const write = (id: string, file: string, at: number) =>
      JSON.stringify({ id, ts: at, provider: 'claude', kind: 'tool', tool: 'write', name: 'Write', title: '', status: 'done', input: { file_path: file }, startedAt: at })
    await put(join(dataDir, 'sessions', 'old.jsonl'), `${write('w', 'src/a.ts', 10)}\n`)
    await put(join(dataDir, 'sessions', 'new.jsonl'), `${write('w1', join(projectPath, 'src', 'a.ts'), 30)}\n${write('w2', 'src/b.ts', 40)}\n`)
    const sessions = await start([meta('old', {}), meta('new', {}), meta('none', {})])
    expect(await sessions.editedBy(join(projectPath, 'src', 'a.ts'))).toEqual([
      { sessionId: 'new', at: 30 },
      { sessionId: 'old', at: 10 },
    ])
    expect(await sessions.editedBy(join(projectPath, 'src', 'c.ts'))).toEqual([])
  })
})

describe('SessionService.ask (ask_user)', () => {
  const form = { type: 'form' as const, title: 'Angaben', fields: [{ key: 'name', label: 'Name', type: 'text' as const }] }

  async function asking() {
    let sink: RunSink | null = null
    const run = { alive: true, send: async () => {}, interrupt: async () => {}, stop: async () => {}, respond: vi.fn() } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], {
      start: async (_options, s) => {
        sink = s
        return run
      },
    })
    let runtime: SessionRuntime | null = null
    sessions.on('event', (event: { type: string; runtime?: SessionRuntime }) => {
      if (event.type === 'runtime') runtime = event.runtime!
    })
    await sessions.send('chat', { text: 'los' })
    sink!.runtime({ status: 'running' })
    const card = async () => ((await sessions.history('chat'))!.items as ChatItem[]).find((i) => i.kind === 'interaction')
    return { sessions, run, runtime: () => runtime!, card, sink: () => sink! }
  }

  it('shows the form in the chat, waits for the answer and goes back to work', async () => {
    const { sessions, run, runtime, card } = await asking()
    const answer = sessions.ask('chat', form)
    const item = await card()
    expect(item).toMatchObject({ state: 'pending', request: form })
    expect(runtime().status).toBe('waiting')

    await sessions.respond('chat', item!.id, { type: 'form', action: 'submit', values: { name: 'Nexa' } })
    expect(await answer).toEqual({ type: 'form', action: 'submit', values: { name: 'Nexa' } })
    expect(await card()).toMatchObject({ state: 'answered', response: { values: { name: 'Nexa' } } })
    expect(runtime().status).toBe('running')
    // Nexa asked, not the CLI.
    expect(run.respond).not.toHaveBeenCalled()
  })

  it('keeps waiting for the answer while a message goes into the turn and the CLI says it runs', async () => {
    const { sessions, runtime, card, sink } = await asking()
    void sessions.ask('chat', form)
    const item = await card()
    // Another chat's message (or one the user sent meanwhile) goes into the turn: Claude Code starts on it.
    await sessions.send('chat', { text: 'Nachricht aus einem anderen Chat' })
    sink().runtime({ status: 'running' })
    expect(runtime().status).toBe('waiting')

    await sessions.respond('chat', item!.id, { type: 'form', action: 'submit', values: { name: 'Nexa' } })
    expect(runtime().status).toBe('running')
  })

  it('keeps waiting for a question of the CLI until it is answered', async () => {
    const { runtime, sink } = await asking()
    const question: InteractionItem = { kind: 'interaction', id: 'q1', ts: 0, provider: 'claude', request: form, state: 'pending' }
    sink().item(question)
    sink().runtime({ status: 'waiting' })
    // A step of the turn starts (a prompt sent meanwhile is taken up): the question is still open.
    sink().runtime({ status: 'running' })
    expect(runtime().status).toBe('waiting')

    sink().item({ ...question, state: 'answered' })
    sink().runtime({ status: 'running' })
    expect(runtime().status).toBe('running')
  })

  it('goes unanswered when the turn stops or the CLI gives up on the call', async () => {
    const { sessions, card } = await asking()
    const stopped = sessions.ask('chat', form)
    await sessions.interrupt('chat')
    expect(await stopped).toBeNull()
    expect(await card()).toMatchObject({ state: 'cancelled' })

    const gone = new AbortController()
    const abandoned = sessions.ask('chat', form, gone.signal)
    gone.abort()
    expect(await abandoned).toBeNull()
  })

  it('ends the other waiting tool calls of the chat when its turn stops, not those of the next turn', async () => {
    const { sessions } = await asking()
    const signal = sessions.callSignal('chat')
    expect(signal.aborted).toBe(false)
    await sessions.interrupt('chat')
    expect(signal.aborted).toBe(true)
    expect(sessions.callSignal('chat').aborted).toBe(false)
    expect(sessions.callSignal('gibt-es-nicht').aborted).toBe(true)
  })
})

describe('SessionService prompt pictures', () => {
  it('gives another device only the pictures of the chat’s prompts', async () => {
    const picture = join(root, 'bild.png')
    const other = join(root, 'geheim.png')
    await put(picture, 'PNG')
    await put(other, 'PNG')
    const run = { alive: true, send: async () => {}, stop: async () => {} } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], { start: async () => run })
    await sessions.send('chat', { text: 'schau', images: [picture] })
    expect(await sessions.promptImage('chat', picture)).toEqual({ type: 'image/png', data: Buffer.from('PNG').toString('base64') })
    expect(await sessions.promptImage('chat', other)).toBeNull()
  })

  it('still gives the pictures of waiting prompts taken back, for the composer that took them', async () => {
    const picture = join(root, 'zurueck.png')
    await put(picture, 'PNG')
    let sink: RunSink | null = null
    const run = { alive: true, send: async () => {}, withdraw: async () => true, stop: async () => {} } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], {
      start: async (_options, s) => {
        sink = s
        return run
      },
    })
    await sessions.send('chat', { text: 'erste' })
    sink!.runtime({ status: 'running' })
    await sessions.send('chat', { text: 'zweite', images: [picture] })

    expect(await sessions.withdrawQueued('chat')).toHaveLength(1)
    expect(await sessions.promptImage('chat', picture)).toEqual({ type: 'image/png', data: Buffer.from('PNG').toString('base64') })
  })
})

describe('SessionService with checkpoints', () => {
  it('keeps the files before a prompt, counts its turn’s changes and rewinds them', async () => {
    projectPath = join(root, 'project')
    await put(join(projectPath, 'a.txt'), 'before\n')
    let sink: RunSink | null = null
    const sent: string[] = []
    const run = {
      alive: true,
      // The agent at work: it changes the file once the prompt reached it.
      send: async (input: RunInput) => {
        sent.push(input.text)
        await writeFile(join(projectPath, 'a.txt'), 'after\n')
      },
      stop: async () => {},
    } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], { start: async (_options, s) => ((sink = s), run) }, null, new Checkpoints(join(root, 'checkpoints')))
    const items: ChatItem[] = []
    sessions.on('event', (event) => {
      if (event.type === 'item') items.push(event.item)
    })
    await sessions.send('chat', { text: 'ändere a' })
    sink!.item({ kind: 'turn', id: 'turn1', ts: 2, provider: 'claude', status: 'done' })
    sink!.runtime({ status: 'idle' })
    // Counting runs git: under the load of the whole suite that takes longer than `waitFor`'s second.
    await vi.waitFor(() => expect(items.findLast((i) => i.kind === 'turn')).toMatchObject({ fileChanges: { files: 1, insertions: 1, deletions: 1 } }), {
      timeout: 15_000,
    })

    const prompt = items.find((i) => i.kind === 'user')!
    expect((await sessions.changes('chat')).prompts.map((p) => [p.promptId, p.files.map((f) => f.rel)])).toEqual([[prompt.id, ['a.txt']]])
    expect((await sessions.rewindPreview('chat', prompt.id)).files.map((f) => [f.rel, f.status])).toEqual([['a.txt', 'modified']])
    expect(await sessions.rewindFiles('chat', prompt.id)).toEqual({ files: 1, failed: [] })
    expect(await readFile(join(projectPath, 'a.txt'), 'utf8')).toBe('before\n')
    expect(items.findLast((i) => i.kind === 'notice')).toMatchObject({ rewind: { promptId: prompt.id, prompt: 'ändere a', files: [join(projectPath, 'a.txt')] } })

    // The CLI hears of it with the next prompt.
    await sessions.send('chat', { text: 'weiter' })
    expect(sent[1]).toContain('<nexa-rewind>')
    expect(sent[1]).toContain(join(projectPath, 'a.txt'))
  }, 30_000)

  it('keeps none with the setting off', async () => {
    projectPath = join(root, 'project')
    await put(join(projectPath, 'a.txt'), 'before\n')
    settings = { ...settings, chat: { ...settings.chat, checkpoints: false } }
    const run = { alive: true, send: async () => {}, stop: async () => {} } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], { start: async () => run }, null, new Checkpoints(join(root, 'checkpoints')))
    await sessions.send('chat', { text: 'ändere a' })
    expect(await sessions.changes('chat')).toEqual({ prompts: [], undo: null, disabled: true })
  })
})

describe('SessionService at a limit', () => {
  it('says so until something happens, and keeps when it goes on until the next prompt', async () => {
    let sink: RunSink | null = null
    const run = { alive: true, send: async () => {}, stop: async () => {} } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], {
      start: async (_options, s) => {
        sink = s
        return run
      },
    })
    let runtime: SessionRuntime | null = null
    const attentions: string[] = []
    sessions.on('event', (event) => {
      if (event.type === 'runtime') runtime = event.runtime
    })
    sessions.on('attention', (_id, attention) => attentions.push(`${attention.kind} ${'accountId' in attention ? attention.accountId : ''}`))
    await sessions.send('chat', { text: 'erste' })
    sink!.runtime({ status: 'running' })
    expect(await sessions.limitState('chat')).toBeNull()

    sink!.item({ kind: 'turn', id: 'turn1', ts: 2, provider: 'claude', status: 'error', error: 'Limit erreicht', limit: true })
    sink!.runtime({ status: 'idle' })
    expect(attentions).toEqual(['limit claude-a'])
    expect(await sessions.limitState('chat')).toEqual({ provider: 'claude', accountId: 'claude-a' })

    const resume = { at: 5, accountId: 'claude-b', byUser: true }
    sessions.setResume('chat', resume)
    expect(runtime!.resume).toEqual(resume)
    // The CLI ends: the chat still goes on later.
    sink!.exited()
    expect(runtime!).toMatchObject({ status: 'idle', resume })

    await sessions.send('chat', { text: 'weiter' })
    expect(runtime!).not.toHaveProperty('resume')
    expect(await sessions.limitState('chat')).toBeNull()
  })
})

describe('SessionService titles', () => {
  /** A CLI whose title for the first prompt comes when the test says so. */
  async function titled(patch: Partial<SessionMeta> = { titleSource: 'auto', title: 'Neuer Chat' }) {
    let give: (title: string | null) => void = () => {}
    const asked: string[] = []
    const run = {
      alive: true,
      send: async () => {},
      stop: async () => {},
      title: (prompt: string) => {
        asked.push(prompt)
        return new Promise<string | null>((resolve) => (give = resolve))
      },
    } as unknown as AgentRun
    const sessions = await start([meta('chat', patch)], { start: async () => run })
    const title = () => sessions.list()[0]!.title
    /** The title arrives; the session service takes it up a tick later. */
    const answer = async (value: string | null) => {
      give(value)
      await new Promise((r) => setTimeout(r, 0))
    }
    return { sessions, asked, title, answer }
  }

  it('shows the first line until the model names the chat', async () => {
    const { sessions, asked, title, answer } = await titled()
    await sessions.send('chat', { text: 'Wie plane ich eine Reise nach Kyoto?\nMit Kindern.' })

    expect(title()).toBe('Wie plane ich eine Reise nach Kyoto?')
    expect(asked).toEqual(['Wie plane ich eine Reise nach Kyoto?\nMit Kindern.'])
    await answer('Familienreise nach Kyoto')
    expect(title()).toBe('Familienreise nach Kyoto')
    expect(sessions.list()[0]!.titleSource).toBe('auto')
  })

  it('asks only for the first prompt', async () => {
    const { sessions, asked, answer } = await titled()
    await sessions.send('chat', { text: 'erste' })
    await answer('Titel')
    await sessions.send('chat', { text: 'zweite' })
    expect(asked).toEqual(['erste'])
  })

  it('keeps a name the user gave meanwhile', async () => {
    const { sessions, title, answer } = await titled()
    await sessions.send('chat', { text: 'erste' })
    await sessions.update('chat', { title: 'Mein Name' })
    await answer('Vom Modell')
    expect(title()).toBe('Mein Name')
  })

  it('keeps the first line without a title', async () => {
    const { sessions, title, answer } = await titled()
    await sessions.send('chat', { text: 'erste' })
    await answer(null)
    expect(title()).toBe('erste')
  })

  it('asks nothing when the setting is off or the chat has a name', async () => {
    settings.chat.autoTitles = false
    const off = await titled()
    await off.sessions.send('chat', { text: 'erste' })
    expect(off.asked).toEqual([])
    expect(off.title()).toBe('erste')
    await off.sessions.dispose()

    settings.chat.autoTitles = true
    const named = await titled({ titleSource: 'user', title: 'Mein Name' })
    await named.sessions.send('chat', { text: 'erste' })
    expect(named.asked).toEqual([])
    expect(named.title()).toBe('Mein Name')
  })
})

describe('SessionService with a session taken over from Codex', () => {
  const imported = () => meta('chat', { provider: 'codex', cli: { codex: { sessionId: THREAD, seenItems: 0, accountId: 'codex-a' } }, importedFrom: THREAD })

  it('reads its history once, through the app-server of the account that keeps it', async () => {
    const asked: string[] = []
    readHistory = async (accountId, sessionId) => {
      asked.push(`${accountId}:${sessionId}`)
      return [{ kind: 'user', id: 'u1', ts: 1, provider: 'codex', text: 'Hallo' }]
    }
    const sessions = await start([imported()])

    expect((await sessions.history('chat'))!.items).toMatchObject([{ kind: 'user', text: 'Hallo' }])
    expect((await sessions.history('chat'))!.items).toHaveLength(1)
    expect(asked).toEqual([`codex-a:${THREAD}`])
    const saved = sessions.list()[0]!
    expect(saved).not.toHaveProperty('importedFrom')
    // Codex has seen all of it: the next prompt doesn't send it again as context.
    expect(saved.cli.codex!.seenItems).toBe(1)
  })

  it('says so when Codex keeps no history of it', async () => {
    readHistory = async () => []
    const sessions = await start([imported()])
    expect((await sessions.history('chat'))!.items).toMatchObject([{ kind: 'notice', level: 'warning' }])
  })
})

describe('SessionService with what came to its Claude Code transcript outside Nexa', () => {
  const SYNCED = 1_700_000_000_000
  const iso = (ms: number) => new Date(ms).toISOString()
  const transcript = () => join(claudeA, 'projects', claudeProjectKey(CWD), `${GONE}.jsonl`)
  const chat = () => meta('chat', { cli: { claude: { sessionId: GONE, seenItems: 2, accountId: 'claude-a', configDir: claudeA, synced: SYNCED } } })
  const line = (entry: object) => `${JSON.stringify({ sessionId: GONE, cwd: CWD, ...entry })}\n`
  const assistant = (id: string, ts: number, text: string) =>
    line({ type: 'assistant', uuid: `${id}-${ts}`, timestamp: iso(ts), message: { id, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } } })

  it('takes its own turn, whose last line Claude Code wrote after the turn ended, for nothing from outside', async () => {
    const items: ChatItem[] = [
      { kind: 'user', id: 'nexa-u1', ts: SYNCED - 5000, provider: 'claude', text: 'Frage' },
      { kind: 'assistant', id: 'm1:0', ts: SYNCED - 100, provider: 'claude', text: 'Antwort' },
    ]
    await put(join(dataDir, 'sessions', 'chat.jsonl'), items.map((item) => `${JSON.stringify(item)}\n`).join(''))
    await put(transcript(), line({ type: 'user', uuid: 'u1', timestamp: iso(SYNCED - 5000), message: { role: 'user', content: 'Frage' } }) + assistant('m1', SYNCED + 50, 'Antwort'))
    await utimes(transcript(), new Date(), new Date(SYNCED + 60))
    const sessions = await start([chat()])

    const detail = await sessions.open('chat')
    expect(detail.items.map((i) => i.id)).toEqual(['nexa-u1', 'm1:0'])
    expect(sessions.list()[0]!.cli.claude!.synced).toBe(SYNCED + 50)
  })

  it('takes in an answer that came outside Nexa', async () => {
    await put(join(dataDir, 'sessions', 'chat.jsonl'), `${JSON.stringify({ kind: 'assistant', id: 'm1:0', ts: SYNCED - 100, provider: 'claude', text: 'Antwort' })}\n`)
    await put(transcript(), assistant('m1', SYNCED - 100, 'Antwort') + assistant('m2', SYNCED + 5000, 'Von dort'))
    await utimes(transcript(), new Date(), new Date(SYNCED + 6000))
    const sessions = await start([chat()])

    const detail = await sessions.open('chat')
    expect(detail.items).toMatchObject([{ id: 'm1:0' }, { kind: 'notice', text: 'Außerhalb von Nexa weitergeführt' }, { id: 'm2:0', text: 'Von dort' }, { kind: 'turn' }])
  })
})

describe('SessionService with what came to its Codex thread outside Nexa', () => {
  const SYNCED = 1_700_000_000_000
  const rollout = () => join(codexA, 'sessions', '2026', '11', '23', `rollout-2026-11-23T10-00-00-${THREAD}.jsonl`)
  const chat = () => meta('chat', { provider: 'codex', cli: { codex: { sessionId: THREAD, seenItems: 0, accountId: 'codex-a', synced: SYNCED } } })
  const turn = (n: number, at: number): ChatItem[] => [
    { kind: 'user', id: `u${n}`, ts: at, provider: 'codex', text: `Im Terminal ${n}` },
    { kind: 'assistant', id: `a${n}`, ts: at + 1000, provider: 'codex', text: `Dort ${n}` },
    { kind: 'turn', id: `turn:t${n}`, ts: at + 2000, provider: 'codex', status: 'done' },
  ]

  it('takes in the turns finished elsewhere under one note, and reads again only when the thread changed', async () => {
    await put(rollout())
    await utimes(rollout(), new Date(), new Date(SYNCED + 10_000))
    const asked: (number | undefined)[] = []
    let history = turn(1, SYNCED + 3000)
    readHistory = async (_account, _thread, since) => {
      asked.push(since)
      return history
    }
    elsewhere = 'Codex außerhalb von Nexa'
    const sessions = await start([chat()])

    const detail = await sessions.open('chat')
    expect(detail.runtime.openElsewhere).toEqual({ provider: 'codex', where: 'Codex außerhalb von Nexa' })
    expect(detail.items).toMatchObject([
      { kind: 'notice', provider: 'codex', text: 'Außerhalb von Nexa weitergeführt', detail: 'Ein Prompt mit Antwort aus Codex übernommen' },
      { id: 'u1' },
      { id: 'a1' },
      { id: 'turn:t1' },
    ])
    expect(asked).toEqual([SYNCED])
    expect(sessions.list()[0]!.cli.codex!.synced).toBe(SYNCED + 5000)
    expect(sessions.list()[0]!.preview).toBe('Dort 1')

    expect(await sessions.syncCli('chat')).toBe(0)
    expect(asked).toHaveLength(1)

    // The next turn there: into the same note, as nothing came in Nexa between.
    history = [...history, ...turn(2, SYNCED + 20_000)]
    await utimes(rollout(), new Date(), new Date(SYNCED + 30_000))
    expect(await sessions.syncCli('chat')).toBe(3)
    const items = (await sessions.history('chat'))!.items as ChatItem[]
    expect(items.filter((i) => i.kind === 'notice')).toMatchObject([{ detail: '2 Prompts mit Antworten aus Codex übernommen' }])
    expect(items.map((i) => i.id).slice(1)).toEqual(['u1', 'a1', 'turn:t1', 'u2', 'a2', 'turn:t2'])
  })

  it('lets go of the thread after a minute without a turn, so that Codex elsewhere can open it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let sink: RunSink | null = null
      const run = {
        alive: true,
        send: async () => {},
        stop: vi.fn(async () => {
          run.alive = false
        }),
      }
      const sessions = await start([meta('chat', { provider: 'codex' })], {
        start: async (_options, s) => {
          sink = s
          return run as unknown as AgentRun
        },
      })
      await sessions.send('chat', { text: 'Hallo' })
      sink!.cliSession(THREAD)
      sink!.runtime({ status: 'running', connected: true })
      await vi.advanceTimersByTimeAsync(120_000)
      expect(run.stop).not.toHaveBeenCalled()

      sink!.item({ kind: 'turn', id: 'turn:t1', ts: Date.now(), provider: 'codex', status: 'done' })
      sink!.runtime({ status: 'idle' })
      await vi.advanceTimersByTimeAsync(59_000)
      expect(run.stop).not.toHaveBeenCalled()
      const before = Date.now()
      await vi.advanceTimersByTimeAsync(2000)
      expect(run.stop).toHaveBeenCalledOnce()
      // All the thread got up to here was Nexa's own: its server alone had it.
      expect(sessions.list()[0]!.cli.codex!.synced).toBeGreaterThanOrEqual(before)
      expect((await sessions.open('chat')).runtime).toMatchObject({ status: 'idle', connected: false })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('SessionService ending idle CLIs', () => {
  /** A Claude Code run that finished its turn: the test reports for it through `sink`. */
  async function idleClaude() {
    let sink: RunSink | null = null
    const run = {
      alive: true,
      send: async () => {},
      stop: vi.fn(async () => {
        run.alive = false
      }),
    }
    const sessions = await start([meta('chat', {})], {
      start: async (_options, s) => {
        sink = s
        return run as unknown as AgentRun
      },
    })
    await sessions.send('chat', { text: 'Hallo' })
    sink!.cliSession(GONE)
    sink!.runtime({ status: 'running' })
    return { run, sink: () => sink! }
  }

  it('ends Claude Code after the minutes of the setting without a turn', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      settings.chat.releaseIdleMinutes = 5
      const { run, sink } = await idleClaude()
      sink().runtime({ status: 'idle' })
      await vi.advanceTimersByTimeAsync(4 * 60_000)
      expect(run.stop).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(61_000)
      expect(run.stop).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps it while a shell runs in the background, and never with 0', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      settings.chat.releaseIdleMinutes = 5
      const { run, sink } = await idleClaude()
      const shell: ToolItem = {
        kind: 'tool',
        id: 't1',
        ts: 1,
        provider: 'claude',
        tool: 'bash',
        name: 'Bash',
        title: 'Server',
        status: 'done',
        startedAt: 1,
        shell: { taskId: 'b1', background: true, status: 'running' },
      }
      sink().item(shell)
      sink().runtime({ status: 'idle' })
      await vi.advanceTimersByTimeAsync(20 * 60_000)
      expect(run.stop).not.toHaveBeenCalled()

      // It ended: the next look lets the CLI go.
      sink().item({ ...shell, shell: { ...shell.shell!, status: 'done' } })
      await vi.advanceTimersByTimeAsync(6 * 60_000)
      expect(run.stop).toHaveBeenCalledOnce()

      settings.chat.releaseIdleMinutes = 0
      const other = await idleClaude()
      other.sink().runtime({ status: 'idle' })
      await vi.advanceTimersByTimeAsync(120 * 60_000)
      expect(other.run.stop).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('SessionService with Antigravity CLI', () => {
  const CONVERSATION = '1cdfb3c6-7f4b-4e69-a335-d6dfab82fbfb'
  const TRAJECTORY = '0ec8cdec-a0e2-498d-9a20-ba2d9acf3538'
  const SYNCED = 1_700_000_000_000
  const linked = (patch: Partial<SessionMeta> = {}) =>
    meta('chat', { provider: 'antigravity', cli: { antigravity: { sessionId: CONVERSATION, seenItems: 2, accountId: 'claude-a', configDir: agyA } }, ...patch })

  /** A fake run of the CLI: its starts recorded, its sink to answer with. */
  function cli() {
    const starts: RunOptions[] = []
    let sink: RunSink | null = null
    const run = {
      alive: true,
      send: async () => {},
      stop: async () => {
        run.alive = false
      },
    }
    const provider: Partial<AgentProvider> = {
      start: async (options, s) => {
        starts.push(options)
        sink = s
        run.alive = true
        return run as unknown as AgentRun
      },
    }
    return { provider, starts, sink: () => sink! }
  }

  it('reads the history of a conversation taken over once, through the account that keeps it', async () => {
    const asked: string[] = []
    readHistory = async (accountId, sessionId) => {
      asked.push(`${accountId}:${sessionId}`)
      return [{ kind: 'user', id: 'u1', ts: 1, provider: 'antigravity', text: 'Hallo' }]
    }
    const sessions = await start([linked({ importedFrom: CONVERSATION })])
    expect((await sessions.history('chat'))!.items).toMatchObject([{ kind: 'user', text: 'Hallo' }])
    expect(asked).toEqual([`claude-a:${CONVERSATION}`])
    expect(sessions.list()[0]!.cli.antigravity!.seenItems).toBe(1)
  })

  it('takes in the turns of prompts made outside Nexa, and reads again only when the conversation changed', async () => {
    const file = await writeConversation(agyA, CONVERSATION, TRAJECTORY, [
      [USER_STEP, SYNCED - 5000],
      [15, SYNCED - 4000],
      [USER_STEP, SYNCED + 3000],
      [15, SYNCED + 4000],
    ])
    await utimes(file, new Date(), new Date(SYNCED + 10_000))
    const asked: (number | undefined)[] = []
    readHistory = async (_account, _id, since) => {
      asked.push(since)
      return [
        { kind: 'user', id: 'u2', ts: SYNCED + 3000, provider: 'antigravity', text: 'Im Terminal' },
        { kind: 'assistant', id: 'a2', ts: SYNCED + 3001, provider: 'antigravity', parentId: null, text: 'Dort' },
        { kind: 'turn', id: 't2', ts: SYNCED + 4000, provider: 'antigravity', status: 'done' },
      ]
    }
    const sessions = await start([linked({ cli: { antigravity: { sessionId: CONVERSATION, seenItems: 0, accountId: 'claude-a', configDir: agyA, synced: SYNCED } } })])

    expect((await sessions.open('chat')).items).toMatchObject([
      { kind: 'notice', text: 'Außerhalb von Nexa weitergeführt', detail: 'Ein Prompt mit Antwort aus Antigravity CLI übernommen' },
      { id: 'u2' },
      { id: 'a2' },
      { id: 't2' },
    ])
    expect(asked).toEqual([SYNCED])
    expect(sessions.list()[0]!.cli.antigravity!.synced).toBe(SYNCED + 4000)
    expect(await sessions.syncCli('chat')).toBe(0)
    expect(asked).toHaveLength(1)
  })

  it('goes on from before an edited prompt in a copy of the conversation, cut there', async () => {
    const { provider, starts, sink } = cli()
    const sessions = await start([meta('chat', { provider: 'antigravity' })], provider)
    const turn = (n: number) => {
      sink().item({ kind: 'assistant', id: `a${n}`, ts: Date.now(), provider: 'antigravity', parentId: null, text: `Antwort ${n}` })
      sink().item({ kind: 'turn', id: `turn:t${n}`, ts: Date.now(), provider: 'antigravity', status: 'done' })
      sink().runtime({ status: 'idle' })
    }
    await sessions.send('chat', { text: 'erste' })
    sink().cliSession(CONVERSATION)
    turn(1)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await sessions.send('chat', { text: 'zweite' })
    turn(2)
    const [first, second] = ((await sessions.history('chat'))!.items as ChatItem[]).filter((i) => i.kind === 'user')
    // As Antigravity wrote it: each prompt's step a moment after Nexa sent it.
    await writeConversation(agyA, CONVERSATION, TRAJECTORY, [
      [USER_STEP, first!.ts + 1],
      [15, first!.ts + 2],
      [USER_STEP, second!.ts + 1],
      [15, second!.ts + 2],
    ])

    await sessions.edit('chat', second!.id, { text: 'zweite, anders' })

    const started = starts.at(-1)!
    expect(started.resumeId).toBeDefined()
    expect(started.resumeId).not.toBe(CONVERSATION)
    expect(started.fork).toBeUndefined()
    expect(readSteps(conversationFile(agyA, started.resumeId!))).toHaveLength(2)
    const saved = sessions.list()[0]!
    expect(saved.cli.antigravity).toMatchObject({ sessionId: started.resumeId, seenItems: 3 })
    // The conversation with the old prompt stays the chat's, to go along when it is deleted.
    expect(saved.earlierCli).toEqual([{ antigravity: expect.objectContaining({ sessionId: CONVERSATION }) }])
  })

  it('branches off with a copy of the conversation, while the chat it came from keeps its own', async () => {
    await writeConversation(agyA, CONVERSATION, TRAJECTORY, [
      [USER_STEP, 1000],
      [15, 2000],
    ])
    const { provider, starts } = cli()
    const sessions = await start([linked()], provider)

    const fork = await sessions.fork('chat')
    expect(fork.cli.antigravity).toMatchObject({ sessionId: CONVERSATION, fork: { at: expect.any(String) } })
    await sessions.send(fork.id, { text: 'weiter' })

    const started = starts.at(-1)!
    expect(started.resumeId).not.toBe(CONVERSATION)
    expect(readSteps(conversationFile(agyA, started.resumeId!))).toHaveLength(2)
    expect(sessions.list().find((m) => m.id === fork.id)!.cli.antigravity).toMatchObject({ sessionId: started.resumeId, seenItems: 2 })
    expect(sessions.list().find((m) => m.id === 'chat')!.cli.antigravity!.sessionId).toBe(CONVERSATION)
  })

  it('starts anew with the chat as context when nothing of the conversation comes before the edited prompt', async () => {
    await writeConversation(agyA, CONVERSATION, TRAJECTORY, [
      [USER_STEP, Date.now() + 60_000],
      [15, Date.now() + 61_000],
    ])
    const { provider, starts } = cli()
    const sessions = await start([linked({ cli: { antigravity: { sessionId: CONVERSATION, seenItems: 2, accountId: 'claude-a', configDir: agyA, fork: { at: String(Date.now()) } } } })], provider)

    await sessions.send('chat', { text: 'weiter' })

    expect(starts.at(-1)!.resumeId).toBeUndefined()
    expect((await sessions.history('chat'))!.items).toContainEqual(expect.objectContaining({ kind: 'notice', text: 'Unterhaltung von Antigravity CLI nicht abgezweigt' }))
  })
})

describe('SessionService for nx', () => {
  it('keeps the arguments given for the CLI of a new chat', async () => {
    const sessions = await start([])
    expect((await sessions.create({ projectId: 'p1', cliArgs: ['--model', 'opus'] })).cliArgs).toEqual({ claude: ['--model', 'opus'] })
    expect(await sessions.create({ projectId: 'p1', cliArgs: [] })).not.toHaveProperty('cliArgs')
  })

  it("starts the CLI with the chat's own arguments, and counts the chat as running while it is up", async () => {
    let options: RunOptions | null = null
    let sink: RunSink | null = null
    const run = { alive: true, send: async () => {}, stop: async () => {} } as unknown as AgentRun
    const sessions = await start([meta('chat', { cliArgs: { claude: ['--model', 'opus'], codex: ['-c', 'a=1'] } }), meta('other', {})], {
      start: async (o, s) => {
        options = o
        sink = s
        return run
      },
    })
    expect(sessions.running().size).toBe(0)
    await sessions.send('chat', { text: 'los' })
    sink!.runtime({ status: 'running' })
    expect(options!.extraArgs).toEqual(['--model', 'opus'])
    expect([...sessions.running()]).toEqual(['chat'])
  })
})

describe('SessionService.storage', () => {
  it('counts Nexa’s history and the CLI’s files', async () => {
    await claudeSession(claudeA, GONE)
    await put(join(dataDir, 'sessions', 'chat.jsonl'), '1234')
    const sessions = await start([meta('chat', { cli: { claude: { sessionId: GONE, seenItems: 0 } } }), meta('empty', {})])
    const bytes = async () => Object.fromEntries((await sessions.storage()).map((s) => [s.id, s.bytes]))

    expect(await bytes()).toEqual({ chat: 4 + 9, empty: 0 })
    settings.chat.deleteCliConversations = false
    expect(await bytes()).toEqual({ chat: 4, empty: 0 })
  })
})

describe('SessionService.edit', () => {
  /** A chat with two finished turns of a CLI; the CLI's starts and prompts are recorded. */
  async function talked(provider: 'claude' | 'codex') {
    let sink: RunSink | null = null
    const starts: RunOptions[] = []
    const sent: string[] = []
    const run = {
      alive: true,
      send: async (input: RunInput) => void sent.push(input.text),
      stop: async () => {
        run.alive = false
      },
    }
    const sessions = await start([meta('chat', { provider })], {
      start: async (options, s) => {
        starts.push(options)
        sink = s
        run.alive = true
        return run as unknown as AgentRun
      },
    })
    const turn = (n: number) => {
      sink!.item({ kind: 'assistant', id: provider === 'codex' ? `a${n}` : `msg_${n}:0`, ts: n * 10 + 1, provider, text: `Antwort ${n}` })
      sink!.item({ kind: 'turn', id: provider === 'codex' ? `turn:t${n}` : `r${n}`, ts: n * 10 + 2, provider, status: 'done' })
      sink!.runtime({ status: 'idle' })
    }
    // Where the CLI keeps the conversation, for the next start to find it.
    if (provider === 'codex') await put(join(codexA, 'sessions', '2026', '11', '23', `rollout-2026-11-23T10-00-00-${THREAD}.jsonl`))
    await sessions.send('chat', { text: 'erste' })
    sink!.cliSession(provider === 'codex' ? THREAD : GONE)
    turn(1)
    await sessions.send('chat', { text: 'zweite' })
    turn(2)
    const events: SessionEvent[] = []
    sessions.on('event', (event) => void events.push(event))
    const items = async () => (await sessions.history('chat'))!.items as ChatItem[]
    const prompt = async (text: string) => (await items()).find((i) => i.kind === 'user' && i.text === text)!.id
    const shown = async () => (await items()).map((i) => (i.kind === 'user' ? i.text : i.kind === 'notice' ? `notice:${i.text}` : i.id))
    return { sessions, starts, sent, events, prompt, shown, run, sink: () => sink! }
  }

  it('ends the turn the agent works on and goes on from the changed prompt', async () => {
    const { sessions, starts, sent, prompt, shown, run, sink } = await talked('codex')
    await sessions.send('chat', { text: 'dritte' })
    sink().runtime({ status: 'running' })
    sink().item({ kind: 'assistant', id: 'a3', ts: 31, provider: 'codex', text: 'Antwort 3, halb', streaming: true })
    // The fake is the same for every start: what counts is that it was stopped before.
    const stop = run.stop
    let stopped = 0
    run.stop = async () => {
      stopped++
      await stop()
    }

    await sessions.edit('chat', await prompt('dritte'), { text: 'dritte, anders' })

    expect(stopped).toBe(1)
    expect(await shown()).toEqual(['erste', 'a1', 'turn:t1', 'zweite', 'a2', 'turn:t2', 'dritte, anders'])
    expect(starts.at(-1)).toMatchObject({ resumeId: THREAD, fork: { at: 't2' } })
    expect(sent.at(-1)).toBe('dritte, anders')
  })

  it('waits for a shell in the background from before the prompt, not for one after it', async () => {
    const { sessions, prompt, shown, sink } = await talked('codex')
    const shell = { taskId: 'b1', background: true, status: 'running' as const }
    sink().item({ kind: 'tool', id: 'sh', ts: 25, provider: 'codex', tool: 'bash', name: 'Bash', title: 'Befehl', status: 'done', shell, startedAt: 25 })
    await sessions.send('chat', { text: 'dritte' })

    await expect(sessions.edit('chat', await prompt('dritte'), { text: 'anders' })).rejects.toThrow('Hintergrund')
    expect(await shown()).toContain('dritte')

    await sessions.edit('chat', await prompt('zweite'), { text: 'zweite, anders' })
    expect(await shown()).toEqual(['erste', 'a1', 'turn:t1', 'zweite, anders'])
  })

  it('goes on from the Codex turn before the prompt, in a fork of the thread', async () => {
    const { sessions, starts, sent, events, prompt, shown } = await talked('codex')

    await sessions.edit('chat', await prompt('zweite'), { text: 'zweite, anders' })

    expect(await shown()).toEqual(['erste', 'a1', 'turn:t1', 'zweite, anders'])
    expect(events).toContainEqual({ type: 'truncated', sessionId: 'chat', length: 3 })
    expect(starts.at(-1)).toMatchObject({ resumeId: THREAD, fork: { at: 't1' } })
    expect(sent.at(-1)).toBe('zweite, anders')
    const saved = sessions.list()[0]!
    expect(saved.cli.codex).toMatchObject({ sessionId: THREAD, fork: { at: 't1' }, seenItems: 3 })
    // The thread with the old prompt stays the chat's, to go along when it is deleted.
    expect(saved.earlierCli).toEqual([{ codex: expect.objectContaining({ sessionId: THREAD }) }])
  })

  it('goes on from Claude Code’s answer before the prompt', async () => {
    const { sessions, starts, prompt } = await talked('claude')
    const entries = [
      { type: 'user', uuid: 'u1', message: { role: 'user', content: 'erste' } },
      { type: 'assistant', uuid: 'x1', message: { id: 'msg_1', role: 'assistant', content: [{ type: 'text', text: 'Antwort 1' }] } },
      { type: 'user', uuid: 'u2', message: { role: 'user', content: 'zweite' } },
      { type: 'assistant', uuid: 'x2', message: { id: 'msg_2', role: 'assistant', content: [{ type: 'text', text: 'Antwort 2' }] } },
    ]
    await put(join(claudeA, 'projects', claudeProjectKey(CWD), `${GONE}.jsonl`), entries.map((e) => JSON.stringify(e)).join('\n'))

    await sessions.edit('chat', await prompt('zweite'), { text: 'zweite, anders' })

    expect(starts.at(-1)).toMatchObject({ resumeId: GONE, fork: { at: 'x1' } })
    expect(sessions.list()[0]!.cli.claude).toMatchObject({ fork: { at: 'x1' }, seenItems: 3 })
  })

  it('starts the CLI anew when the first prompt changes', async () => {
    const { sessions, starts, sent, prompt, shown } = await talked('codex')

    await sessions.edit('chat', await prompt('erste'), { text: 'ganz anders' })

    expect(await shown()).toEqual(['ganz anders'])
    expect(starts.at(-1)!.resumeId).toBeUndefined()
    expect(sent.at(-1)).toBe('ganz anders')
    expect(sessions.list()[0]!.earlierCli).toHaveLength(1)
  })

  it('leaves the chat as it is when the prompt can’t go out', async () => {
    const { sessions, prompt, shown } = await talked('codex')
    settings.codex.enabled = false

    await expect(sessions.edit('chat', await prompt('zweite'), { text: 'anders' })).rejects.toThrow('ausgeschaltet')
    expect(await shown()).toEqual(['erste', 'a1', 'turn:t1', 'zweite', 'a2', 'turn:t2'])
  })
})

describe('SessionService.clear', () => {
  /** A chat with one finished turn in GONE; the CLI's starts and prompts are recorded. */
  async function talked(patch: Partial<SessionMeta> = {}) {
    let sink: RunSink | null = null
    const starts: RunOptions[] = []
    const sent: string[] = []
    /** The prompts the model was asked to name the chat by; it names it „Über <prompt>“. */
    const asked: string[] = []
    const title = async (prompt: string) => {
      asked.push(prompt)
      return `Über ${prompt}`
    }
    const run = { alive: true, send: async (input: RunInput) => void sent.push(input.text), stop: async () => {}, title } as unknown as AgentRun
    const sessions = await start([meta('chat', { title: 'Mein Chat', pinned: true, ...patch })], {
      start: async (options, s) => {
        starts.push(options)
        sink = s
        return run
      },
    })
    await sessions.send('chat', { text: 'erste' })
    sink!.cliSession(GONE)
    sink!.item({ kind: 'assistant', id: 'a1', ts: 2, provider: 'claude', text: 'Antwort' })
    sink!.item({ kind: 'turn', id: 'turn1', ts: 3, provider: 'claude', status: 'done' })
    sink!.runtime({ status: 'idle', context: { used: 1000, max: 200_000 } as never })
    const items = async () => (await sessions.history('chat'))!.items as ChatItem[]
    return { sessions, sink: () => sink!, starts, sent, asked, items }
  }

  it('names a chat the model named again by its first prompt after it', async () => {
    const { sessions, asked } = await talked({ titleSource: 'auto', title: 'Neue Session' })
    await new Promise((r) => setTimeout(r, 0))
    expect(sessions.list()[0]!.title).toBe('Über erste')

    await sessions.clear('chat')
    await sessions.send('chat', { text: 'zweite' })
    await sessions.send('chat', { text: 'dritte' })
    await new Promise((r) => setTimeout(r, 0))

    expect(asked).toEqual(['erste', 'zweite'])
    expect(sessions.list()[0]).toMatchObject({ title: 'Über zweite', titleSource: 'auto' })
  })

  it('keeps a name the user gave', async () => {
    const { sessions, asked } = await talked()
    await sessions.clear('chat')
    await sessions.send('chat', { text: 'zweite' })
    await new Promise((r) => setTimeout(r, 0))

    expect(asked).toEqual([])
    expect(sessions.list()[0]).toMatchObject({ title: 'Mein Chat', titleSource: 'user' })
  })

  it('starts a new conversation in the same chat, without what came before', async () => {
    const { sessions, starts, sent, items } = await talked()

    const cleared = await sessions.clear('chat')

    expect(cleared).toMatchObject({ id: 'chat', title: 'Mein Chat', pinned: true, cli: {}, contextFrom: 4 })
    expect(cleared.earlierCli).toEqual([{ claude: expect.objectContaining({ sessionId: GONE }) }])
    expect(cleared).not.toHaveProperty('context')
    expect((await items()).at(-1)).toMatchObject({ kind: 'notice', cleared: true, text: 'Kontext geleert' })

    await sessions.send('chat', { text: 'zweite' })
    expect(starts.map((o) => o.resumeId)).toEqual([undefined, undefined])
    // No context from before: the CLI gets the prompt alone.
    expect(sent).toEqual(['erste', 'zweite'])
  })

  it('hands no CLI what came before, not when switching either', async () => {
    const { sessions, sent } = await talked()
    await sessions.clear('chat')
    await sessions.update('chat', { provider: 'codex' })
    await sessions.send('chat', { text: 'zweite' })
    expect(sent.at(-1)).toBe('zweite')
  })

  it('adds nothing when nothing was said since', async () => {
    const { sessions, items } = await talked()
    await sessions.clear('chat')
    const count = (await items()).length
    const again = await sessions.clear('chat')
    expect((await items()).length).toBe(count)
    expect(again.earlierCli).toHaveLength(1)
  })

  it('waits for the agent to finish', async () => {
    const { sessions, sink } = await talked()
    sink().runtime({ status: 'running' })
    await expect(sessions.clear('chat')).rejects.toThrow('lässt er sich leeren')
  })

  it('takes the conversations from before along when the chat is deleted', async () => {
    await claudeSession(claudeA, GONE)
    const { sessions } = await talked()
    await sessions.clear('chat')
    expect(await sessions.remove(['chat'])).toMatchObject({ removed: ['chat'], trashed: 3 })
  })

  it('leaves them to the chat a fork came from', async () => {
    const { sessions } = await talked()
    await sessions.clear('chat')
    const fork = await sessions.fork('chat')
    expect(fork).not.toHaveProperty('earlierCli')
    expect(fork.contextFrom).toBe(4)
  })
})

describe('SessionService.runShell', () => {
  const TOKEN = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'

  async function chat() {
    projectPath = root
    const sent: string[] = []
    let sink: RunSink | null = null
    // The CLI names its conversation with the first prompt, as the real ones do.
    const run = { alive: true, send: async (input: RunInput) => void (sent.push(input.text), sink!.cliSession(GONE)), stop: async () => {} } as unknown as AgentRun
    const sessions = await start([meta('chat', {})], {
      start: async (_options, s) => {
        sink = s
        return run
      },
    })
    return { sessions, sent }
  }

  /** The user's command in the chat once it ended. */
  async function ended(sessions: SessionService): Promise<ToolItem> {
    for (let i = 0; i < 400; i++) {
      const item = (await sessions.history('chat'))!.items.find((t): t is ToolItem => t.kind === 'tool' && !!t.byUser)
      if (item && item.status !== 'running') return item
      await new Promise((r) => setTimeout(r, 50))
    }
    throw new Error('the command did not end')
  }

  it('runs a command in the chat’s folder and keeps it with its secrets masked', async () => {
    const { sessions } = await chat()
    await sessions.runShell('chat', `echo token=${TOKEN}`)
    const item = await ended(sessions)

    expect(item).toMatchObject({ byUser: true, status: 'done', exitCode: 0, detail: 'echo token=••••' })
    expect(item.output).toContain('token=••••')
    await service!.dispose()
    const transcript = await readFile(join(dataDir, 'sessions', 'chat.jsonl'), 'utf8')
    expect(transcript).toContain('echo token=••••')
    expect(transcript).not.toContain(TOKEN)
  }, 20_000)

  it('hands the commands to the CLI with the next prompt, once', async () => {
    const { sessions, sent } = await chat()
    await sessions.runShell('chat', `echo ${TOKEN}`)
    await ended(sessions)

    await sessions.send('chat', { text: 'Was sagst du dazu?' })
    await sessions.send('chat', { text: 'Und jetzt?' })

    expect(sent[0]).toMatch(/^<nexa-shell>\n[^]*\n\$ echo ••••\n••••\n\[exit code 0\]\n<\/nexa-shell>\n\nWas sagst du dazu\?$/)
    expect(sent[0]).not.toContain(TOKEN)
    expect(sent[1]).toBe('Und jetzt?')
  }, 20_000)

  it('stops a command', async () => {
    const { sessions } = await chat()
    await sessions.runShell('chat', process.platform === 'win32' ? 'Start-Sleep -Seconds 30' : 'sleep 30')
    await new Promise((r) => setTimeout(r, 500))
    const running = (await sessions.history('chat'))!.items.find((t) => t.kind === 'tool')!
    await sessions.stopShell('chat', running.id)

    expect(await ended(sessions)).toMatchObject({ status: 'denied', exitCode: undefined })
  }, 20_000)

  describe('going on afterwards', () => {
    /** A chat whose agent answered once and rests, as after „Bitte führe git push aus“. */
    async function answered() {
      projectPath = root
      const sent: string[] = []
      let sink: RunSink | null = null
      const run = { alive: true, send: async (input: RunInput) => void (sent.push(input.text), sink!.cliSession(GONE)), stop: async () => {} } as unknown as AgentRun
      const sessions = await start([meta('chat', {})], {
        start: async (_options, s) => {
          sink = s
          return run
        },
      })
      await sessions.send('chat', { text: 'Push bitte' })
      sink!.item({ kind: 'assistant', id: 'a1', ts: Date.now(), provider: 'claude', parentId: null, text: 'Führe bitte `git push` aus.' })
      sink!.item({ kind: 'turn', id: 'turn:1', ts: Date.now(), provider: 'claude', status: 'done' })
      sink!.runtime({ status: 'idle' })
      sent.length = 0
      return { sessions, sent, sink: () => sink! }
    }

    async function until(check: () => boolean): Promise<void> {
      for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 20))
    }

    /** Once none of the user's commands runs any more. */
    async function settled(sessions: SessionService): Promise<void> {
      for (let i = 0; i < 400; i++) {
        const items = (await sessions.history('chat'))!.items
        if (!items.some((t) => t.kind === 'tool' && t.byUser && t.status === 'running')) return
        await new Promise((r) => setTimeout(r, 50))
      }
      throw new Error('a command did not end')
    }

    it('hands the command to the agent by itself once it ended', async () => {
      const { sessions, sent } = await answered()
      await sessions.runShell('chat', `echo ${TOKEN}`)
      await ended(sessions)
      await until(() => sent.length > 0)

      expect(sent).toHaveLength(1)
      expect(sent[0]).toMatch(/^<nexa-shell>\n[^]*\n\$ echo ••••\n••••\n\[exit code 0\]\n<\/nexa-shell>\n\nThe commands above have finished\./)
      expect(sent[0]).not.toContain(TOKEN)
      const users = (await sessions.history('chat'))!.items.filter((i) => i.kind === 'user')
      expect(users.at(-1)).toMatchObject({ afterShell: true, text: 'Weiter nach „echo ••••“' })
      expect((await sessions.list()).find((m) => m.id === 'chat')?.preview).not.toContain('Weiter nach')

      // Gone with it: the next prompt doesn't bring the command again.
      await sessions.send('chat', { text: 'Danke' })
      expect(sent[1]).toBe('Danke')
    }, 20_000)

    it('waits for the next prompt when switched off, while the agent works or for a stopped command', async () => {
      const { sessions, sent, sink } = await answered()
      settings.chat.shellContinues = false
      await sessions.runShell('chat', 'echo eins')
      await ended(sessions)

      settings.chat.shellContinues = true
      sink().runtime({ status: 'running' })
      await sessions.runShell('chat', 'echo zwei')
      await settled(sessions)

      sink().runtime({ status: 'idle' })
      await sessions.runShell('chat', process.platform === 'win32' ? 'Start-Sleep -Seconds 30' : 'sleep 30')
      await new Promise((r) => setTimeout(r, 500))
      const running = (await sessions.history('chat'))!.items.findLast((t) => t.kind === 'tool' && t.byUser)!
      await sessions.stopShell('chat', running.id)
      await settled(sessions)
      await new Promise((r) => setTimeout(r, 200))

      expect(sent).toEqual([])
      await sessions.send('chat', { text: 'Und?' })
      expect(sent[0]).toContain('$ echo eins')
      expect(sent[0]).toContain('$ echo zwei')
      expect(sent[0]).toContain('[stopped by the user]')
    }, 30_000)

    it('doesn’t go on in a chat without an answer yet', async () => {
      const { sessions, sent } = await chat()
      await sessions.runShell('chat', 'echo hallo')
      await ended(sessions)
      await new Promise((r) => setTimeout(r, 200))

      expect(sent).toEqual([])
    }, 20_000)
  })
})

describe('SessionService between chats', () => {
  /** Two chats whose CLIs take what they are sent; `sent` has it per chat. */
  async function twoChats() {
    const sent: Record<string, RunInput[]> = {}
    const sessions = await start([meta('a', { title: 'Plan' }), meta('b', { title: 'Review', provider: 'codex' })], {
      start: async (options: RunOptions) =>
        ({ alive: true, send: async (input: RunInput) => void (sent[options.sessionId] ??= []).push(input), stop: async () => {} }) as unknown as AgentRun,
    })
    const users = async (id: string) => ((await sessions.history(id))!.items as ChatItem[]).filter((i) => i.kind === 'user')
    return { sessions, sent, users }
  }

  it('delivers a message marked with the chat it came from', async () => {
    const { sessions, sent, users } = await twoChats()
    await sessions.sendFromChat('a', 'b', 'Bitte prüfen.')

    expect(await users('b')).toMatchObject([{ text: 'Bitte prüfen.', from: { sessionId: 'a', title: 'Plan', provider: 'claude' } }])
    expect(sent.b![0]!.text).toMatch(/^<nexa-message from-chat="Plan" chat-id="a" cli="Claude Code">\nBitte prüfen\.\n<\/nexa-message>/)
    expect(sent.b![0]!.text).toContain('(to: "a")')
  })

  it('stops two chats that keep answering each other, until the user writes', async () => {
    const { sessions } = await twoChats()
    for (let i = 0; i < 10; i++) await sessions.sendFromChat(i % 2 ? 'b' : 'a', i % 2 ? 'a' : 'b', `#${i}`)
    await expect(sessions.sendFromChat('a', 'b', 'noch eine')).rejects.toThrow(/10 messages between chats in a row/)

    await sessions.send('a', { text: 'Weiter so' })
    await expect(sessions.sendFromChat('a', 'b', 'noch eine')).resolves.toBeUndefined()
  })

  it('names the CLI and account a chat runs with', async () => {
    const { sessions } = await twoChats()
    expect(sessions.chatAccount('b')?.provider).toBe('codex')
    await sessions.send('a', { text: 'Los' })
    expect(sessions.chatAccount('a')).toEqual({ provider: 'claude', accountId: 'claude-a' })
    expect(sessions.chatAccount('gone')).toBeNull()
  })

  it('refuses a message to the chat itself', async () => {
    const { sessions } = await twoChats()
    await expect(sessions.sendFromChat('a', 'a', 'x')).rejects.toThrow(/cannot send to itself/)
  })

  it('starts a new chat beside the sender with its first message', async () => {
    const { sessions, sent, users } = await twoChats()
    const created = await sessions.newFromChat('a', { provider: 'codex', text: 'Schau dir das an', title: 'Codex-Review' })

    expect(created).toMatchObject({ projectId: 'p1', provider: 'codex', title: 'Codex-Review', titleSource: 'user' })
    expect(await users(created.id)).toMatchObject([{ text: 'Schau dir das an', from: { sessionId: 'a' } }])
    expect(sent[created.id]).toHaveLength(1)
    expect(sessions.peerChats().map((c) => c.title)).toContain('Codex-Review')
  })
})

describe('SessionService with helpers', () => {
  /** A coordinator whose CLIs all take what they are sent; `end` ends a chat's turn. */
  async function team(git: WorktreeGit | null = null) {
    settings.tools.chatTools = true
    settings.tools.teams = true
    const sinks: Record<string, RunSink> = {}
    const sent: Record<string, RunInput[]> = {}
    const sessions = await start(
      [meta('boss', { title: 'Plan' })],
      {
        start: async (options: RunOptions, sink: RunSink) => {
          sinks[options.sessionId] = sink
          return {
            alive: true,
            send: async (input: RunInput) => {
              ;(sent[options.sessionId] ??= []).push(input)
              sink.runtime({ status: 'running' })
            },
            interrupt: async () => end(options.sessionId, 'interrupted'),
            stop: async () => {},
          } as unknown as AgentRun
        },
      },
      git,
    )
    let turns = 0
    const end = (id: string, status: 'done' | 'interrupted' = 'done') => {
      sinks[id]!.item({ kind: 'turn', id: `turn${turns++}`, ts: Date.now(), provider: 'claude', status })
      sinks[id]!.runtime({ status: 'idle' })
    }
    const helper = (title: string, patch: object = {}) => sessions.newFromChat('boss', { provider: 'claude', text: 'Los', title, helper: true, ...patch })
    return { sessions, sent, end, sinks, helper }
  }

  it('ties a helper to its coordinator, tells it so, and lets it start no chats', async () => {
    const { sessions, sent, helper } = await team()
    const created = await helper('Review')
    expect(created.helper).toEqual({ of: 'boss', awaiting: true })
    expect(sessions.peerChats().find((c) => c.id === created.id)?.helperOf).toBe('boss')
    expect(sent[created.id]![0]!.text).toContain('Nexa hands it your last answer')
    await expect(sessions.newFromChat(created.id, { provider: 'claude', text: 'x' })).rejects.toThrow(/helpers do not start chats/)
  })

  it('starts none while the user has helpers off', async () => {
    const { sessions, helper } = await team()
    settings.tools.teams = false
    await expect(helper('Review')).rejects.toThrow(/turned helpers off/)
    expect(sessions.list()).toHaveLength(1)
  })

  it('keeps to the number of helpers at work, also for several asked for at once', async () => {
    const { sessions, helper, end } = await team()
    settings.tools.teamHelpers = 2
    const results = await Promise.allSettled([helper('a'), helper('b'), helper('c')])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected'])
    const a = sessions.list().find((m) => m.title === 'a')!
    end(a.id)
    await helper('c')
    // One that is idle would be a third at work too.
    await expect(sessions.sendFromChat('boss', a.id, 'Noch etwas')).rejects.toThrow(/2 helpers of this chat are at work/)
    expect(a.helper).toEqual({ of: 'boss', awaiting: true })
  })

  it('refuses a proposal of more helpers than may work', async () => {
    const { sessions, helper } = await team()
    settings.tools.teamHelpers = 2
    await helper('a')
    expect(() => sessions.requireHelpers('boss', ['codex'])).not.toThrow()
    expect(() => sessions.requireHelpers('boss', ['codex', 'claude'])).toThrow()
  })

  it('tells the CLI once that the user switched between Team and Alone', async () => {
    const { sessions, sent, end } = await team()
    const prompt = async (text: string) => {
      await sessions.send('boss', { text })
      end('boss')
      return sent.boss!.at(-1)!.text
    }
    expect(await prompt('1')).not.toContain('nexa-team-mode')
    // These tests have no MCP server; only a run that reaches it is told.
    ;(sessions as unknown as { sessions: Map<string, { mcpToken: string | null }> }).sessions.get('boss')!.mcpToken = 'token'
    await sessions.update('boss', { team: true })
    expect(await prompt('2')).toContain('set this chat to Team')
    expect(await prompt('3')).not.toContain('nexa-team-mode')
    await sessions.update('boss', { team: false })
    expect(await prompt('4')).toContain('back to Alone')
  })

  it('starts none once a limit of the account is used up to the cap', async () => {
    const { helper } = await team()
    usage = [{ accountId: 'claude-a', windows: [{ usedPercent: 85 }, { usedPercent: 99, resetsAt: 1 }] }]
    await expect(helper('a')).rejects.toThrow(/85 % of a limit/)
    settings.tools.teamUsagePercent = 90
    await expect(helper('a')).resolves.toBeDefined()
  })

  it('gives a helper a worktree of its own from the folder’s commit', async () => {
    projectPath = join(root, 'project')
    const added: { name: string; base?: string }[] = []
    const { sessions, helper } = await team({
      addWorktree: async (cwd, name, given = {}) => {
        added.push({ name: name ?? '', base: given.base })
        return { path: join(cwd, '.claude', 'worktrees', name!), branch: `worktree-${name}`, root: cwd, base: 'main' }
      },
      removeWorktree: async () => null,
    })
    const created = await helper('Größe prüfen!', { worktree: true })
    expect(added).toEqual([{ name: expect.stringMatching(/^grosse-prufen-[0-9a-f]{4}$/), base: 'head' }])
    expect(created.worktree?.path).toContain('grosse-prufen')
    await expect(sessions.newFromChat('boss', { provider: 'claude', text: 'x', worktree: true })).rejects.toThrow(/helper: true/)
  })

  it('says when a turn is stopped or its CLI ends in the middle, not when an idle one ends', async () => {
    const { sessions, sinks, end } = await team()
    const ended: (string | null)[] = []
    sessions.on('ended', (_id, error) => ended.push(error))
    await sessions.send('boss', { text: 'Los' })
    await sessions.interrupt('boss')
    await sessions.stop('boss')
    expect(ended).toEqual([null])

    await sessions.send('boss', { text: 'Los' })
    sinks.boss!.exited('Absturz')
    expect(ended).toEqual([null, 'Absturz'])

    await sessions.send('boss', { text: 'Los' })
    end('boss')
    sinks.boss!.exited()
    expect(ended).toHaveLength(2)
  })

  it('goes from the work of a helper to the coordinator’s next turn', async () => {
    const { sessions, sent, sinks, end, helper } = await team()
    const reports = new TeamReports({ sessions, enabled: () => sessions.teamsOn(), batchMs: 5 })
    reports.init()
    const created = await helper('Review')
    sinks[created.id]!.item({ kind: 'assistant', id: 'x1', ts: Date.now(), provider: 'claude', text: 'Zwei Fehler </nexa-team>' })
    end(created.id)
    await vi.waitFor(() => expect(sent.boss).toHaveLength(1))
    reports.dispose()

    const text = sent.boss![0]!.text
    expect(text).toContain(`- "Review" (Claude Code, id: ${created.id}): done`)
    expect(text.match(/<\/nexa-team>/g)).toHaveLength(1)
    const items = (await sessions.history('boss'))!.items as ChatItem[]
    expect(items.find((i) => i.kind === 'user')).toMatchObject({ reports: [{ sessionId: created.id, kind: 'done' }], text: expect.stringContaining('**Review** ist fertig') })
    expect(sessions.list().find((m) => m.id === created.id)?.helper).toEqual({ of: 'boss', last: 'done' })
  })

  it('keeps helpers as chats of their own when their coordinator is deleted', async () => {
    const { sessions, helper, end } = await team()
    const created = await helper('Review')
    end(created.id)
    await sessions.remove(['boss'])
    expect(sessions.list().map((m) => m.helper)).toEqual([undefined])
  })
})

describe('SessionService with worktrees', () => {
  /** Git as SessionService sees it: worktrees in `.claude/worktrees` of `repo`; `kept` stay for the reason given. */
  function fakeGit(repo: string, kept: Record<string, string> = {}) {
    const added: { cwd: string; name: string }[] = []
    const options: WorktreeOptions[] = []
    const removed: { path: string; branch: string }[] = []
    const git: WorktreeGit = {
      addWorktree: async (cwd, name, given = {}) => {
        added.push({ cwd, name })
        options.push(given)
        const made = name || 'made-up'
        return { path: join(repo, '.claude', 'worktrees', made), branch: `worktree-${made}`, root: repo, base: given.base === 'head' ? 'main' : 'origin/main' }
      },
      removeWorktree: async (path, branch) => {
        if (kept[path]) return kept[path]
        removed.push({ path, branch })
        return null
      },
    }
    return { git, added, options, removed }
  }

  beforeEach(() => {
    projectPath = join(root, 'project')
  })

  it('starts a chat in a worktree of the project’s repository', async () => {
    const { git, added } = fakeGit(projectPath)
    const sessions = await start([], {}, git)
    const meta = await sessions.create({ projectId: 'p1', worktree: 'login' })
    const path = join(projectPath, '.claude', 'worktrees', 'login')
    expect(added).toEqual([{ cwd: projectPath, name: 'login' }])
    expect(meta).toMatchObject({ projectId: 'p1', cwd: path, worktree: { path, branch: 'worktree-login', base: 'origin/main' } })
  })

  it('branches from the default branch of origin unless the dialog chose the folder’s state', async () => {
    const { git, options } = fakeGit(projectPath)
    const sessions = await start([], {}, git)
    await sessions.create({ projectId: 'p1', worktree: 'a' })
    const head = await sessions.create({ projectId: 'p1', worktree: 'b', worktreeBase: 'head' })
    await sessions.create({ projectId: 'p1', worktree: 'c', worktreeBase: 'nonsense' as never })
    expect(options.map((o) => o.base)).toEqual(['fresh', 'head', 'fresh'])
    expect(head.worktree?.base).toBe('main')
  })

  it('tells git which worktrees a chat works in, so one entered again isn’t reset under it', async () => {
    const { git, options } = fakeGit(projectPath)
    const sessions = await start([], {}, git)
    const first = await sessions.create({ projectId: 'p1', worktree: 'login' })
    expect(options[0]!.inUse!(first.worktree!.path)).toBe(true)
    expect(options[0]!.inUse!(join(projectPath, '.claude', 'worktrees', 'other'))).toBe(false)
  })

  it('puts the chat in a project for the repository when the worktree lies outside the project', async () => {
    const repo = join(root, 'repo')
    const { git, added } = fakeGit(repo)
    const sessions = await start([], {}, git)
    const meta = await sessions.create({ projectId: 'p1', cwd: join(repo, 'packages', 'app'), worktree: '' })
    expect(added).toEqual([{ cwd: join(repo, 'packages', 'app'), name: '' }])
    expect(madeProjects).toEqual([{ id: 'p2', path: repo }])
    expect(meta).toMatchObject({ projectId: 'p2', cwd: join(repo, '.claude', 'worktrees', 'made-up') })
  })

  it('makes no worktree for a chat it refuses', async () => {
    settings.codex.enabled = false
    const { git, added } = fakeGit(projectPath)
    const sessions = await start([], {}, git)
    await expect(sessions.create({ projectId: 'p1', provider: 'codex', worktree: 'x' })).rejects.toThrow()
    expect(added).toEqual([])
  })

  it('removes a worktree with the last chat in it, and tells why one stays', async () => {
    const tree = (name: string) => join(projectPath, '.claude', 'worktrees', name)
    const own = (name: string) => ({ cwd: tree(name), worktree: { path: tree(name), branch: `worktree-${name}` } })
    const { git, removed } = fakeGit(projectPath, { [tree('wip')]: 'Darin sind Änderungen, die noch nicht committet sind.' })
    const sessions = await start(
      [meta('one', own('a')), meta('fork', own('a')), meta('wip', own('wip')), meta('added', own('c')), meta('beside', { dirs: [tree('c')] }), meta('plain', {})],
      {},
      git,
    )

    expect((await sessions.remove(['one'])).worktreesKept).toBeUndefined()
    expect(removed).toEqual([])

    const result = await sessions.remove(['fork', 'wip', 'added', 'plain'])
    expect(removed).toEqual([{ path: tree('a'), branch: 'worktree-a' }])
    expect(result.worktreesKept).toEqual([{ path: tree('wip'), reason: 'Darin sind Änderungen, die noch nicht committet sind.' }])
  })

  it('lets go of the worktree when the chat moves out of it', async () => {
    const path = join(projectPath, '.claude', 'worktrees', 'a')
    const sessions = await start([meta('chat', { cwd: path, worktree: { path, branch: 'worktree-a' } })], {}, fakeGit(projectPath).git)
    const moved = await sessions.move('chat', { projectId: 'p1' })
    expect(moved.worktree).toBeUndefined()
    expect(moved.cwd).toBeUndefined()
  })
})

describe('SessionService.restart', () => {
  /** A chat that talked with Claude Code once; the CLI's starts, stops and prompts are recorded. */
  async function talked() {
    let sink: RunSink | null = null
    const starts: RunOptions[] = []
    const sent: string[] = []
    let stopped = 0
    const run = {
      alive: true,
      send: async (input: RunInput) => void sent.push(input.text),
      stop: async () => {
        stopped++
        run.alive = false
      },
    }
    const sessions = await start([meta('chat', {})], {
      start: async (options, s) => {
        starts.push(options)
        sink = s
        run.alive = true
        return run as unknown as AgentRun
      },
    })
    await sessions.send('chat', { text: 'erste' })
    sink!.cliSession(GONE)
    sink!.item({ kind: 'assistant', id: 'msg_1:0', ts: 11, provider: 'claude', text: 'Antwort' })
    sink!.item({ kind: 'turn', id: 'r1', ts: 12, provider: 'claude', status: 'done' })
    sink!.runtime({ status: 'idle' })
    return { sessions, starts, sent, stopped: () => stopped, sink: () => sink! }
  }

  it('starts the CLI anew on the same conversation, without a prompt', async () => {
    const { sessions, starts, sent, stopped } = await talked()

    await sessions.restart('chat')

    expect(stopped()).toBe(1)
    expect(starts).toHaveLength(2)
    expect(starts[1]).toMatchObject({ resumeId: GONE })
    expect(sent).toEqual(['erste'])
  })

  it('cuts off a turn that runs, and the restart after it no longer comes', async () => {
    const { sessions, starts, stopped, sink } = await talked()
    await sessions.send('chat', { text: 'zweite' })
    sink().runtime({ status: 'running' })
    // A connector switched while it works: its CLI would end after the turn (restartForChange).
    await sessions.setMcpEnabled('chat', 'server', false)
    expect(stopped()).toBe(0)

    await sessions.restart('chat')
    expect(stopped()).toBe(1)
    expect(starts).toHaveLength(2)

    // A turn of the new CLI ends: nothing stops it.
    sink().item({ kind: 'turn', id: 'r2', ts: 22, provider: 'claude', status: 'done' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(stopped()).toBe(1)
  })

  it('leaves the switch of an MCP server to a CLI that keeps it in its files, and starts its chat anew', async () => {
    const switched: unknown[] = []
    let stopped = 0
    const run = { alive: true, send: async () => {}, stop: async () => void (stopped++, (run.alive = false)) }
    const sessions = await start([meta('chat', {})], {
      start: async (_options, sink) => {
        sink.runtime({ status: 'idle' })
        return run as unknown as AgentRun
      },
      setMcpEnabled: async (account, cwd, name, enabled) => void switched.push([account.accountId, cwd, name, enabled]),
    })
    await sessions.send('chat', { text: 'erste' })

    await sessions.setMcpEnabled('chat', 'docs', false)

    expect(switched).toEqual([['claude-a', CWD, 'docs', false]])
    expect(stopped).toBe(1)
  })
})

describe('SessionService with work for after a turn and paused chats', () => {
  /** Chats a and b; each start of a CLI is recorded with what it was sent and whether it was stopped. */
  async function chats() {
    const runs: { alive: boolean; sent: string[]; stopped: number; sink: RunSink }[] = []
    const sessions = await start([meta('a', { title: 'Aufräumer' }), meta('b', {})], {
      start: async (_options, sink) => {
        const run = {
          alive: true,
          sent: [] as string[],
          stopped: 0,
          sink,
          send: async (input: RunInput) => void run.sent.push(input.text),
          stop: async () => {
            run.stopped++
            run.alive = false
          },
        }
        runs.push(run)
        return run as unknown as AgentRun
      },
    })
    const working = async (id: string, text: string) => {
      await sessions.send(id, { text })
      const run = runs.at(-1)!
      run.sink.cliSession(id === 'a' ? GONE : STAYS)
      run.sink.runtime({ status: 'running' })
      return run
    }
    const notices = async (id: string) => ((await sessions.history(id))!.items as ChatItem[]).filter((i) => i.kind === 'notice').map((i) => (i as { text: string }).text)
    return { sessions, runs, working, notices }
  }

  it('runs the work once the turn is over and the CLI has let go', async () => {
    const { sessions, working } = await chats()
    const run = await working('a', 'zieh das Projekt um')
    const seen: boolean[] = []
    sessions.afterTurn('a', 'Projekt umziehen', async () => void seen.push(run.alive))

    run.sink.item({ kind: 'turn', id: 'r1', ts: 2, provider: 'claude', status: 'done' })

    await vi.waitFor(() => expect(seen).toEqual([false]))
    expect(run.stopped).toBe(1)
  })

  it('drops the work of a turn the user stopped, saying so', async () => {
    const { sessions, working, notices } = await chats()
    const run = await working('a', 'zieh das Projekt um')
    const task = vi.fn(async () => undefined)
    sessions.afterTurn('a', 'Projekt umziehen', task)

    run.sink.item({ kind: 'turn', id: 'r1', ts: 2, provider: 'claude', status: 'interrupted' })

    await vi.waitFor(async () => expect(await notices('a')).toContain('Nicht ausgeführt: Projekt umziehen'))
    expect(task).not.toHaveBeenCalled()
  })

  it('restarts the CLI the agent reloaded also when the user stopped the turn, but doesn’t go on by itself', async () => {
    const { sessions, runs, working, notices } = await chats()
    const run = await working('a', 'lade neu')
    sessions.reloadAfterTurn('a', 'weiter mit dem Browser')

    run.sink.item({ kind: 'turn', id: 'r1', ts: 2, provider: 'claude', status: 'interrupted' })

    await vi.waitFor(async () => expect(await notices('a')).toContain('Neu geladen'))
    expect(run.stopped).toBe(1)
    expect(runs).toHaveLength(1)
    expect(await notices('a')).not.toContain('Nicht ausgeführt: Neu laden')
  })

  it('holds the other chats until the holder’s turn ends, then lets those cut off go on', async () => {
    const { sessions, runs, working } = await chats()
    const b = await working('b', 'baue')
    const a = await working('a', 'räum auf')

    expect(await sessions.pauseOthers('a', false)).toEqual({ stopped: [], working: ['b'], interrupted: [] })
    expect(await sessions.pauseOthers('a', true)).toEqual({ stopped: [], working: [], interrupted: ['b'] })
    expect(b.stopped).toBe(1)
    expect(sessions.pausedBy()).toMatchObject({ by: 'a', title: 'Aufräumer' })
    await expect(sessions.send('b', { text: 'weiter' })).rejects.toThrow(/hält die Chats gerade an/)

    a.sink.item({ kind: 'turn', id: 'r1', ts: 2, provider: 'claude', status: 'done' })

    await vi.waitFor(() => expect(runs).toHaveLength(3))
    expect(sessions.pausedBy()).toBeNull()
    expect(runs[2]!.sent).toEqual([settings.chat.continuePrompt.trim() || DEFAULT_CONTINUE_PROMPT])
  })
})

describe('SessionService after a folder moved', () => {
  const old = () => join(root, 'alt')
  const projectsOf = (folder: string) => join(claudeA, 'projects', claudeProjectKey(folder))
  const chat = () => meta('chat', { cli: { claude: { sessionId: GONE, seenItems: 0, accountId: 'claude-a', configDir: claudeA } } })

  beforeEach(async () => {
    projectPath = join(root, 'neu')
    await mkdir(projectPath, { recursive: true })
  })

  it('finds a transcript left behind in the old place, and brings it where Claude Code looks on repair', async () => {
    const left = join(projectsOf(old()), `${GONE}.jsonl`)
    await put(left, `${JSON.stringify({ type: 'user', sessionId: GONE, cwd: old() })}\n`)
    const sessions = await start([chat()])
    const expected = join(projectsOf(projectPath), `${GONE}.jsonl`)

    expect(await sessions.checkChats()).toEqual([{ id: 'chat', title: 'chat', archived: false, folder: projectPath, folderExists: true, transcript: { expected, found: left } }])
    const [repaired] = await sessions.checkChats(projectPath, true)
    expect(repaired?.transcript).toMatchObject({ expected, found: left, repaired: true })
    expect(await readFile(expected, 'utf8')).toContain('"relocated"')
    expect((await sessions.checkChats())[0]?.transcript).toEqual({ expected })
  })

  it('tells of a folder that is gone, and leaves out the chats of other folders', async () => {
    await rm(projectPath, { recursive: true })
    const sessions = await start([chat()])
    expect(await sessions.checkChats()).toMatchObject([{ folderExists: false, transcript: { found: null } }])
    expect(await sessions.checkChats(join(root, 'anderswo'))).toEqual([])
  })

  it('takes the memory of the old folder along, never over a file there', async () => {
    await put(join(projectsOf(old()), 'memory', 'MEMORY.md'), '- [A](a.md) — von früher\n- [B](b.md) — auch\n')
    await put(join(projectsOf(old()), 'memory', 'a.md'), 'a')
    await put(join(projectsOf(old()), 'memory', 'b.md'), 'alt')
    await put(join(projectsOf(projectPath), 'memory', 'MEMORY.md'), '- [B](b.md) — von hier\n')
    await put(join(projectsOf(projectPath), 'memory', 'b.md'), 'neu')
    const sessions = await start([chat()])

    // b.md differs there: it comes along under a name of its own, with its line.
    const renamed = `b-aus-${memoryLabel(old())}.md`
    expect(await sessions.takeMemory('chat', old(), 'copy')).toEqual({ mode: 'copy', files: 3, conflicts: [], renamed: [['b.md', renamed]] })
    expect(await readFile(join(projectsOf(projectPath), 'memory', 'MEMORY.md'), 'utf8')).toBe(
      `- [B](b.md) — von hier\n- [A](a.md) — von früher\n- [B](${renamed}) — auch\n`,
    )
    expect(await readFile(join(projectsOf(projectPath), 'memory', 'b.md'), 'utf8')).toBe('neu')
    expect(await readFile(join(projectsOf(projectPath), 'memory', renamed), 'utf8')).toBe('alt')
    expect(await exists(join(projectsOf(old()), 'memory', 'a.md'))).toBe(true)
    // Nothing to take: none there, or the same folder.
    expect(await sessions.takeMemory('chat', join(root, 'leer'), 'move')).toBeNull()
    expect(await sessions.takeMemory('chat', projectPath, 'move')).toBeNull()
  })

  it('moves the memory by itself only when no other session works in the old folder', async () => {
    await put(join(projectsOf(old()), 'memory', 'a.md'), 'a')
    await put(join(projectsOf(old()), 'andere.jsonl'), '{}\n')
    const sessions = await start([chat()])

    expect(await sessions.takeMemory('chat', old(), 'auto')).toEqual({ mode: 'stayed', chats: 0, transcripts: 1 })
    expect(await exists(join(projectsOf(projectPath), 'memory', 'a.md'))).toBe(false)

    await rm(join(projectsOf(old()), 'andere.jsonl'))
    expect(await sessions.takeMemory('chat', old(), 'auto')).toMatchObject({ mode: 'move', files: 1 })
    expect(await readFile(join(projectsOf(projectPath), 'memory', 'a.md'), 'utf8')).toBe('a')
    // Claude Code's folder of the old one, empty now, goes.
    expect(await exists(projectsOf(old()))).toBe(false)
  })
})
