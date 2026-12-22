import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatItem } from '@shared/chat'
import type { CommandOption, McpAuthStart, ModelDefaults, ModelOption, PluginInfo, ProviderSettings, ProviderStatus, UsageWindow } from '@shared/types'
import { isPlainObject, withTimeout } from '@shared/utils'
import type { AccountEnv } from '../../accounts/account-env'
import { wslLocation, wslUncPath } from '@shared/wsl'
import { CODEX_AUTH_ENV } from '../../accounts/account-env'
import { cliFolder } from '../../wsl/wsl-run'
import { CliBinary, type ResolvedCommand } from '../cli-binary'
import type { McpToolUi } from '@shared/mcp-apps'
import { codexMcpServers, codexToolUis } from '../mcp-servers'
import { byPluginName, codexAuthStart, codexPlugins } from '../plugins'
import type { AccountContext, AgentProvider, AgentRun, CliSessionInfo, McpServerState, RunOptions, RunSink, RunUsage } from '../provider'
import { TITLE_INSTRUCTIONS, TITLE_TIMEOUT_MS, cleanTitle, titleRequest } from '../titles'
import { CodexClient, type CodexServerRequest } from './codex-client'
import { CodexConfig } from './codex-config'
import { codexThreadItems } from './codex-items'
import { codexThreadHeld } from './codex-presence'
import { CodexRun } from './codex-run'

/** Pages of `thread/list` read at most: 5,000 threads, more than anyone keeps. */
const MAX_THREAD_PAGES = 50
/** Turns of `thread/turns/list` per page, and pages at most, when only the newest turns count. */
const TURN_PAGE = 10
const MAX_TURN_PAGES = 20

type Json = Record<string, unknown>

function windowLabel(minutes: number | null | undefined): string {
  if (!minutes) return 'Limit'
  if (minutes === 300) return '5 Stunden'
  if (minutes === 10080) return 'Woche'
  if (minutes >= 40000 && minutes <= 45000) return 'Monat'
  if (minutes % 1440 === 0) return `${minutes / 1440} Tage`
  return minutes % 60 === 0 ? `${minutes / 60} Stunden` : `${minutes} min`
}

/** Codex's rate limit snapshot as Nexa's usage. */
export function usageOfSnapshot(snapshot: unknown, source: RunUsage['source']): RunUsage | null {
  if (!isPlainObject(snapshot)) return null
  const windows: UsageWindow[] = []
  for (const key of ['primary', 'secondary'] as const) {
    const w = snapshot[key]
    if (!isPlainObject(w) || typeof w.usedPercent !== 'number') continue
    const minutes = typeof w.windowDurationMins === 'number' ? w.windowDurationMins : undefined
    windows.push({
      key,
      label: windowLabel(minutes),
      usedPercent: w.usedPercent,
      resetsAt: typeof w.resetsAt === 'number' ? w.resetsAt * 1000 : undefined,
      windowMinutes: minutes,
    })
  }
  return {
    provider: 'codex',
    windows,
    plan: typeof snapshot.planType === 'string' ? snapshot.planType : undefined,
    limited: snapshot.rateLimitReachedType != null || snapshot.spendControlReached === true,
    updatedAt: Date.now(),
    source,
  }
}

/** The app-server of one account (its CODEX_HOME), with the runs it serves. */
interface AccountServer {
  client: CodexClient
  runs: Set<CodexRun>
}

/**
 * Codex through its app-server. Every account has a server of its own, started with the account's
 * CODEX_HOME when it is first needed: a server only knows the login of its folder. Notifications
 * reach the runs by thread id.
 */
export class CodexProvider implements AgentProvider {
  readonly id = 'codex' as const
  readonly binary: CliBinary
  /** Through the app-server of the account: it writes `config.toml` without losing its comments. */
  readonly config = new CodexConfig((account, method, params) => this.server(account).client.request(method, params))
  private readonly servers = new Map<string, AccountServer>()
  private readonly routes = new Map<string, CodexRun>()
  /** The ephemeral threads that name chats (see `title`), with what takes their notifications. */
  private readonly titleThreads = new Map<string, (method: string, params: Json) => void>()
  private modelCache: { models: ModelOption[]; at: number } | null = null
  /** By account and folder. */
  private readonly skillCache = new Map<string, { skills: CommandOption[]; at: number }>()
  /** Limits a server reported on its own, with the account they belong to. */
  onUsage: ((accountId: string, usage: RunUsage) => void) | null = null

  constructor(private readonly settings: () => ProviderSettings) {
    this.binary = new CliBinary(
      {
        names: { win32: ['codex.exe', 'codex.cmd'], posix: ['codex'] },
        installDirs: (home, isWin) => [
          ...(isWin && process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin')] : []),
          ...(isWin && process.env.APPDATA ? [join(process.env.APPDATA, 'npm')] : []),
          join(home, '.local', 'bin'),
        ],
        notFound: 'Codex wurde nicht gefunden. Installiere es oder trage den Pfad unter Einstellungen → CLIs ein.',
        label: 'Codex',
        // In WSL with the distribution's own CODEX_HOME and login: Codex keeps its state in SQLite
        // databases, which Windows and Linux mustn't open at once through /mnt/c. An API key goes along.
        wsl: { forward: CODEX_AUTH_ENV, block: ['CODEX_HOME'] },
      },
      () => this.settings().path,
    )
  }

  /**
   * The server of an account, created (not started yet) when it has none. For a folder in WSL one of
   * its own in that distribution (`cwd`), which serves the account's chats there.
   */
  private server(account: AccountEnv, cwd?: string): AccountServer {
    const distro = cwd ? wslLocation(cwd)?.distro : undefined
    const key = distro ? `${account.accountId}\0wsl:${distro.toLowerCase()}` : account.accountId
    const existing = this.servers.get(key)
    if (existing) return existing
    const runs = new Set<CodexRun>()
    const client: CodexClient = new CodexClient(
      this.binary,
      {
        notification: (method, params) => this.onNotification(account.accountId, key, method, params),
        request: (request) => this.onRequest(client, request),
        exited: (error) => {
          for (const run of runs) run.serverExited(error)
          for (const [threadId, run] of this.routes) if (runs.has(run)) this.routes.delete(threadId)
          runs.clear()
        },
      },
      () => this.settings().extraArgs,
      // Nexa's MCP token goes with each thread (codexMcpConfig), not with the server, which serves all of them.
      () => ({ ...account.set }),
      account.unset,
      // In the distribution's home: `CliBinary.launch` starts it there.
      distro && cwd ? wslUncPath(distro, '/') : undefined,
    )
    const server = { client, runs }
    this.servers.set(key, server)
    return server
  }

  async detect(account: AccountContext): Promise<ProviderStatus> {
    this.binary.invalidate()
    const path = this.binary.resolve()
    const base: ProviderStatus = { id: 'codex', name: 'Codex', installed: !!path, path: path ?? undefined, loggedIn: null, checkedAt: Date.now() }
    if (!path) return base
    const version = await this.binary.version()
    try {
      const response = await this.server(account).client.request('account/read', { refreshToken: false })
      const info = isPlainObject(response.account) ? response.account : null
      return {
        ...base,
        version: version ?? undefined,
        loggedIn: info !== null,
        account: info
          ? {
              email: typeof info.email === 'string' ? info.email : undefined,
              plan: typeof info.planType === 'string' ? info.planType : undefined,
              organization: typeof info.workspaceName === 'string' ? info.workspaceName : undefined,
              authMode: typeof info.type === 'string' ? info.type : undefined,
            }
          : undefined,
      }
    } catch (error) {
      return { ...base, version: version ?? undefined, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async models(account: AccountContext, fresh = false): Promise<ModelOption[]> {
    if (!fresh && this.modelCache && Date.now() - this.modelCache.at < 30 * 60_000) return this.modelCache.models
    try {
      const response = await this.server(account).client.request('model/list', {})
      const data = Array.isArray(response.data) ? response.data.filter(isPlainObject) : []
      const models: ModelOption[] = data
        .filter((m) => m.hidden !== true && typeof m.id === 'string')
        .map((m) => ({
          id: m.id as string,
          label: typeof m.displayName === 'string' ? m.displayName : (m.id as string),
          description: typeof m.description === 'string' ? m.description : undefined,
          efforts: Array.isArray(m.supportedReasoningEfforts)
            ? m.supportedReasoningEfforts.filter(isPlainObject).map((e) => String(e.reasoningEffort))
            : undefined,
          defaultEffort: typeof m.defaultReasoningEffort === 'string' ? m.defaultReasoningEffort : undefined,
          isDefault: m.isDefault === true,
        }))
      if (models.length) this.modelCache = { models, at: Date.now() }
      return models
    } catch {
      return this.modelCache?.models ?? []
    }
  }

  /** Codex names each model's default effort in its list; Ultracode is Claude Code's. */
  async modelDefaults(account: AccountContext, model: string): Promise<ModelDefaults> {
    const models = await this.models(account)
    const found = models.find((m) => m.id === model) ?? (model ? undefined : models.find((m) => m.isDefault))
    return { effort: found?.defaultEffort }
  }

  /** The skills Codex finds for a folder (the user's, the repository's, its own), offered after `/` and `$`. */
  async commands(account: AccountContext, cwd: string): Promise<CommandOption[]> {
    const key = `${account.accountId}\0${cwd}`
    const cached = this.skillCache.get(key)
    if (cached && Date.now() - cached.at < 60_000) return cached.skills
    try {
      const response = await this.server(account, cwd).client.request('skills/list', { cwds: [cliFolder(cwd)] })
      const entries = Array.isArray(response.data) ? response.data.filter(isPlainObject) : []
      const skills = entries
        .flatMap((entry) => (Array.isArray(entry.skills) ? entry.skills.filter(isPlainObject) : []))
        .filter((s) => s.enabled !== false && typeof s.name === 'string' && typeof s.path === 'string')
        .map((s): CommandOption => {
          const face = isPlainObject(s.interface) ? s.interface : {}
          const short = [face.shortDescription, s.shortDescription, s.description].find((d) => typeof d === 'string' && d)
          return { name: s.name as string, description: short as string | undefined, kind: 'skill', insert: `$${s.name as string}`, path: s.path as string }
        })
      this.skillCache.set(key, { skills, at: Date.now() })
      return skills
    } catch {
      return cached?.skills ?? []
    }
  }

  /** The MCP servers of the account's config, as its app-server runs them (the same for every folder). */
  async mcpServers(account: AccountContext): Promise<McpServerState[]> {
    return codexMcpServers(await this.server(account).client.request('mcpServerStatus/list', {}))
  }

  /** Without a thread: the account's app-server reads it from the servers of its config. */
  async readMcpResource(account: AccountContext, _cwd: string, server: string, uri: string): Promise<unknown> {
    return this.server(account).client.request('mcpServer/resource/read', { server, uri })
  }

  async mcpToolUi(account: AccountContext, _cwd: string, server: string, tool: string): Promise<McpToolUi | null> {
    const raw = await this.server(account).client.request('mcpServerStatus/list', { serverName: server, detail: 'toolsAndAuthOnly' })
    return codexToolUis(raw).get(server)?.tools.get(tool) ?? null
  }

  /** Codex reads its MCP servers' config again and connects them anew, for all threads of the account. */
  async reconnectMcp(account: AccountContext): Promise<void> {
    await this.server(account).client.request('config/mcpServer/reload', {})
  }

  /**
   * The app-server signs in to the server itself: it opens a local callback and takes the browser's
   * answer (`mcpServer/oauthLogin/completed`), after which the servers connect anew.
   */
  async authenticateMcp(account: AccountContext, _cwd: string, name: string): Promise<McpAuthStart | null> {
    return codexAuthStart(await this.server(account).client.request('mcpServer/oauth/login', { name }))
  }

  /** The installed plugins, from the marketplaces of the account and of the folder's repository. */
  async plugins(account: AccountContext, cwd: string): Promise<PluginInfo[]> {
    return codexPlugins(await this.server(account, cwd).client.request('plugin/installed', { cwds: [cliFolder(cwd)] })).sort(byPluginName)
  }

  /**
   * `[plugins."<id>"] enabled` in the account's `config.toml`, as Codex writes it when installing.
   * Merged into the table, so the plugin's other keys stay; threads take it at their next start.
   */
  async setPluginEnabled(account: AccountContext, _cwd: string, id: string, enabled: boolean): Promise<void> {
    await this.server(account).client.request('config/value/write', { keyPath: 'plugins', value: { [id]: { enabled } }, mergeStrategy: 'upsert' })
    for (const key of this.skillCache.keys()) if (key.startsWith(`${account.accountId}\0`)) this.skillCache.delete(key)
  }

  /** The default model of the account: Codex's own config may name one this plan can't use. */
  private async defaultModel(account: AccountEnv): Promise<string | undefined> {
    const models = await this.models({ ...account, accessToken: null })
    return (models.find((m) => m.isDefault) ?? models[0])?.id
  }

  async start(options: RunOptions, sink: RunSink): Promise<AgentRun> {
    const model = options.model || (await this.defaultModel(options.account))
    const server = this.server(options.account, options.cwd)
    const run = new CodexRun(
      server.client,
      { ...options, model },
      sink,
      {
        add: (threadId, r) => this.routes.set(threadId, r),
        remove: (r) => {
          for (const [threadId, routed] of this.routes) if (routed === r) this.routes.delete(threadId)
          server.runs.delete(r)
        },
      },
      () => this.commands({ ...options.account, accessToken: null }, options.cwd),
      (prompt) => this.title(options.account, prompt),
    )
    server.runs.add(run)
    try {
      await run.connect()
    } catch (error) {
      server.runs.delete(run)
      throw error
    }
    return run
  }

  /**
   * A title for a chat's first prompt, from an ephemeral thread: Codex saves it nowhere and lists it
   * nowhere. The account's default model at its lowest effort answers in a few seconds; the chat's
   * folder stays out, so its AGENTS.md doesn't go along.
   */
  async title(account: AccountEnv, prompt: string): Promise<string | null> {
    const client = this.server(account).client
    const models = await this.models({ ...account, accessToken: null })
    const model = models.find((m) => m.isDefault) ?? models[0]
    const started = await client.request('thread/start', {
      cwd: tmpdir(),
      approvalPolicy: 'never',
      sandbox: 'read-only',
      ephemeral: true,
      baseInstructions: TITLE_INSTRUCTIONS,
      ...(model ? { model: model.id } : {}),
    })
    const threadId = isPlainObject(started.thread) && typeof started.thread.id === 'string' ? started.thread.id : null
    if (!threadId) return null
    let answer = ''
    try {
      const done = new Promise<void>((resolve, reject) => {
        this.titleThreads.set(threadId, (method, params) => {
          const item = isPlainObject(params.item) ? params.item : null
          if (method === 'item/completed' && item?.type === 'agentMessage' && typeof item.text === 'string') answer = item.text
          else if (method === 'turn/completed') resolve()
          else if (method === 'error' && params.willRetry !== true) reject(new Error('Codex hat keinen Titel gegeben.'))
        })
      })
      // Awaited below; an error while the turn still starts mustn't count as unhandled meanwhile.
      done.catch(() => undefined)
      await client.request('turn/start', {
        threadId,
        input: [{ type: 'text', text: titleRequest(prompt), text_elements: [] }],
        ...(model?.efforts?.length ? { effort: model.efforts[0] } : {}),
      })
      await withTimeout(done, TITLE_TIMEOUT_MS, 'Codex hat keinen Titel gegeben.')
    } finally {
      this.titleThreads.delete(threadId)
      void client.request('thread/unsubscribe', { threadId }).catch(() => undefined)
    }
    return cleanTitle(answer)
  }

  /**
   * The threads saved in the account's folder that a person started (in the terminal, the IDE, the
   * desktop app, an app-server like Nexa), not those of subagents or `codex exec`.
   */
  async sessions(account: AccountContext): Promise<CliSessionInfo[]> {
    const client = this.server(account).client
    const found: CliSessionInfo[] = []
    let cursor: string | null = null
    for (let page = 0; page < MAX_THREAD_PAGES; page++) {
      const response: Record<string, unknown> = await client.request('thread/list', { limit: 100, cursor, sourceKinds: ['cli', 'vscode', 'appServer'] })
      for (const thread of Array.isArray(response.data) ? response.data.filter(isPlainObject) : []) {
        if (typeof thread.id !== 'string' || typeof thread.cwd !== 'string' || thread.ephemeral === true || thread.parentThreadId) continue
        const seconds = (v: unknown) => (typeof v === 'number' ? v * 1000 : null)
        found.push({
          id: thread.id,
          cwd: thread.cwd,
          title: typeof thread.name === 'string' && thread.name.trim() ? thread.name.trim() : null,
          firstPrompt: typeof thread.preview === 'string' && thread.preview.trim() ? thread.preview : null,
          createdAt: seconds(thread.createdAt),
          updatedAt: seconds(thread.updatedAt),
        })
      }
      cursor = typeof response.nextCursor === 'string' ? response.nextCursor : null
      if (!cursor) break
    }
    return found
  }

  /**
   * A thread's chat as Codex keeps it, with every turn. Codex reads it from the account's own records:
   * a rollout only copied into the folder (another account's thread) has none there.
   */
  async history(account: AccountContext, sessionId: string, since?: number): Promise<ChatItem[]> {
    const client = this.server(account).client
    if (since === undefined) {
      const response = await client.request('thread/read', { threadId: sessionId, includeTurns: true })
      return isPlainObject(response.thread) ? codexThreadItems(response.thread) : []
    }
    // The newest turns, page by page, back to one that started well before `since`: the whole of a
    // long thread is megabytes, read every few seconds while a terminal works on it.
    const turns: Json[] = []
    let cursor: string | null = null
    for (let page = 0; page < MAX_TURN_PAGES; page++) {
      const response: Json = await client.request('thread/turns/list', { threadId: sessionId, cursor, limit: TURN_PAGE, sortDirection: 'desc', itemsView: 'full' })
      const data = Array.isArray(response.data) ? response.data.filter(isPlainObject) : []
      turns.push(...data)
      cursor = typeof response.nextCursor === 'string' ? response.nextCursor : null
      if (!cursor || data.some((turn) => typeof turn.startedAt === 'number' && turn.startedAt * 1000 < since - 60_000)) break
    }
    return codexThreadItems({ turns: turns.reverse() })
  }

  /**
   * Another Codex has the thread loaded (the TUI, VS Code, the desktop app): it holds its writer lock,
   * and none of Nexa's servers has it loaded. Those hold it up to a minute after their chat let go.
   */
  async openElsewhere(_account: AccountContext, sessionId: string, configDir: string): Promise<string | null> {
    if (!(await codexThreadHeld(configDir, sessionId))) return null
    for (const { client } of this.servers.values()) {
      if (!client.alive) continue
      const loaded = await client.request('thread/loaded/list', {}).catch(() => null)
      if (Array.isArray(loaded?.data) && loaded.data.includes(sessionId)) return null
    }
    return 'Codex außerhalb von Nexa'
  }

  async usage(account: AccountContext, wake: boolean): Promise<RunUsage | null> {
    if (!this.binary.resolve()) return null
    if (!wake && !this.servers.get(account.accountId)?.client.alive) return null
    try {
      const response = await this.server(account).client.request('account/rateLimits/read', {})
      return usageOfSnapshot(response.rateLimits, 'api')
    } catch {
      return null
    }
  }

  loginCommand(): ResolvedCommand {
    return this.binary.command(['login'])
  }

  /** The server of a removed account ends, with what still runs on it. */
  async forget(accountId: string): Promise<void> {
    for (const key of this.skillCache.keys()) if (key.startsWith(`${accountId}\0`)) this.skillCache.delete(key)
    // Its servers in WSL distributions as well.
    const keys = [...this.servers.keys()].filter((key) => key === accountId || key.startsWith(`${accountId}\0`))
    const servers = keys.map((key) => this.servers.get(key)!)
    for (const key of keys) this.servers.delete(key)
    await Promise.all(servers.map((server) => server.client.stop()))
  }

  /** After a new login in the account's folder: a server without runs starts again, so it uses it. */
  async relogged(accountId: string): Promise<void> {
    const server = this.servers.get(accountId)
    if (server && !server.runs.size) await this.forget(accountId)
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.servers.values()].map((s) => s.client.stop()))
    this.servers.clear()
  }

  /** `key`: the server's (`server`); a server in WSL has the distribution's login, whose limits aren't the account's. */
  private onNotification(accountId: string, key: string, method: string, params: Json): void {
    if (method === 'account/rateLimits/updated') {
      const usage = usageOfSnapshot(params.rateLimits, 'session')
      if (usage && key === accountId) this.onUsage?.(accountId, usage)
      return
    }
    // A sign-in Nexa started is through: the server connects with the new login.
    if (method === 'mcpServer/oauthLogin/completed' && params.success === true) {
      void this.servers.get(key)?.client.request('config/mcpServer/reload', {}).catch(() => undefined)
      return
    }
    const threadId = typeof params.threadId === 'string' ? params.threadId : null
    if (!threadId) return
    const titling = this.titleThreads.get(threadId)
    if (titling) return titling(method, params)
    this.routes.get(threadId)?.notification(method, params)
  }

  private onRequest(client: CodexClient, request: CodexServerRequest): void {
    const threadId = typeof request.params.threadId === 'string' ? request.params.threadId : null
    const run = threadId ? this.routes.get(threadId) : undefined
    if (run) run.request(request)
    else client.respondError(request.id, 'Kein Thread von Nexa.')
  }
}
