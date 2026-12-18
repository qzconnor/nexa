import { randomUUID } from 'node:crypto'
import type { AgentItem, AgentStatus, InteractionItem, InteractionRequest, InteractionResponse, PermissionMode, PermissionOption, ToolItem, TurnItem } from '@shared/chat'
import { compactionNotice } from '@shared/chat'
import type { CommandOption } from '@shared/types'
import { firstLine, isPlainObject } from '@shared/utils'
import { codexToolApprovals } from '../../mcp/tool-grant'
import { cliFolder } from '../../wsl/wsl-run'
import { appResultOf, type McpAppToolResult, type McpToolUi } from '@shared/mcp-apps'
import { codexMcpServers, codexToolUis } from '../mcp-servers'
import type { AgentRun, McpServerState, RunInput, RunOptions, RunSink } from '../provider'
import type { CodexClient, CodexServerRequest } from './codex-client'
import { agentStatusOf, codexItem, codexTurnItem, COLLAB_TITLES, commandView, reasoningText, str, type Json } from './codex-items'
import { codexOverrides } from './codex-overrides'

export const CODEX_POLICY: Record<PermissionMode, { approvalPolicy: string; sandbox: 'read-only' | 'workspace-write' | 'danger-full-access' }> = {
  ask: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  edits: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  plan: { approvalPolicy: 'untrusted', sandbox: 'read-only' },
  auto: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  full: { approvalPolicy: 'never', sandbox: 'danger-full-access' },
}

/**
 * Browser tools may wait long (the user has the browser, a page loads), forms and confirmations as long
 * as the user is away; Codex gives up on MCP tools after 60 s by default. A day, as for Claude Code.
 */
const MCP_TOOL_TIMEOUT_SEC = 24 * 60 * 60

/**
 * Nexa's MCP server in a thread's config (dotted keys over the account's config.toml). One app-server
 * serves all threads of an account, so the session's token goes with the thread as a header instead
 * of the server's environment: each thread drives its own chat's browser.
 */
export function codexMcpConfig(mcp: NonNullable<RunOptions['mcp']>, mode: PermissionMode): Json {
  const tools = codexToolApprovals(mcp, mode)
  // In WSL the stdio bridge (wsl/mcp-bridge.ts), its token in its variables.
  const transport: Json = mcp.bridge
    ? { 'mcp_servers.nexa.command': mcp.bridge.command, 'mcp_servers.nexa.args': mcp.bridge.args, 'mcp_servers.nexa.env': mcp.bridge.env }
    : { 'mcp_servers.nexa.url': mcp.url, 'mcp_servers.nexa.http_headers': { Authorization: `Bearer ${mcp.token}` } }
  return {
    ...transport,
    'mcp_servers.nexa.tool_timeout_sec': MCP_TOOL_TIMEOUT_SEC,
    ...(Object.keys(tools).length ? { 'mcp_servers.nexa.tools': tools } : {}),
  }
}

/**
 * The user's MCP servers switched off for the project, for the thread's config: Codex starts a
 * thread's servers from its config, so they stay off for this thread only. Names that aren't a plain
 * key would split the dotted path and are left out.
 */
export function codexMcpOffConfig(off: readonly string[] | undefined): Json {
  const config: Json = {}
  for (const name of off ?? []) if (/^[\w-]+$/.test(name)) config[`mcp_servers.${name}.enabled`] = false
  return config
}

function sandboxPolicy(mode: PermissionMode, cwd: string, dirs: readonly string[] = []): Json {
  switch (CODEX_POLICY[mode].sandbox) {
    case 'read-only':
      return { type: 'readOnly', networkAccess: false }
    case 'danger-full-access':
      return { type: 'dangerFullAccess' }
    default:
      return { type: 'workspaceWrite', writableRoots: [cwd, ...dirs], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }
  }
}

/**
 * The skills a prompt names with `$name`, as input items next to its text: that is how Codex's own
 * composer hands them over, the text alone only names them.
 */
/**
 * Another Codex has the thread loaded (codex-presence.ts) and Codex refuses it to every other one;
 * its own words name only the thread's id.
 */
export function heldElsewhere(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error)
  if (!/already has an active writer/i.test(message)) return error
  return new Error('Der Chat ist gerade in Codex außerhalb von Nexa offen (Terminal, VS Code oder Codex-App). Schließe ihn dort, dann geht er hier weiter.')
}

export function skillInputs(text: string, skills: readonly CommandOption[]): Json[] {
  const named = new Set([...text.matchAll(/(?:^|\s)\$([\w.:-]+)/g)].map((m) => m[1]!))
  return skills.filter((s) => s.kind === 'skill' && s.path && named.has(s.name)).map((s) => ({ type: 'skill', name: s.name, path: s.path }))
}

interface OpenRequest {
  request: CodexServerRequest
  item: InteractionItem
}

/**
 * One Codex thread, mapped onto Nexa's chat items. The provider owns the app-server and routes the
 * thread's notifications and requests here (and those of the subagents' threads it spawns).
 */
export class CodexRun implements AgentRun {
  threadId = ''
  private turnId: string | null = null
  private turnStartedAt: number | null = null
  private readonly tools = new Map<string, ToolItem | AgentItem>()
  /** Thread of a subagent → its agent item. */
  private readonly children = new Map<string, string>()
  private readonly openRequests = new Map<string, OpenRequest>()
  private readonly thinking = new Set<string>()
  private model: string | undefined
  private effort: string | undefined
  private mode: PermissionMode
  private modeChanged = false
  /** The added folders went with a turn's sandbox policy; the thread keeps it from then on. */
  private dirsSent = false
  private lastTokens: { input: number; output: number } | null = null
  /**
   * The thread's tokens so far (`tokenUsage.total`), and as they stood when the turn began: the turn's
   * own are the difference. `last` is only the turn's last request.
   */
  private threadTokens: TokenCount | null = null
  private turnBase: TokenCount | null = null
  /** What the conversation took up in the context at the last request, for the size before a compaction. */
  private contextUsed: number | undefined
  private compacting: { since: number; before: number | undefined } | null = null
  /** The thread reports compactions as items; the older `thread/compacted` would show them twice. */
  private compactionItems = false
  private closed = false

  constructor(
    private readonly client: CodexClient,
    private readonly options: RunOptions,
    private readonly sink: RunSink,
    private readonly routes: { add(threadId: string, run: CodexRun): void; remove(run: CodexRun): void },
    /** The skills of the thread's folder, for the ones a prompt names. */
    private readonly skills: () => Promise<CommandOption[]> = async () => [],
    /** A title for a prompt, asked of the account's model apart from this thread. */
    private readonly titleOf: (prompt: string) => Promise<string | null> = async () => null,
  ) {
    this.model = options.model || undefined
    this.effort = options.effort || undefined
    this.mode = options.permissionMode
  }

  get alive(): boolean {
    return !this.closed && this.client.alive
  }

  async connect(): Promise<void> {
    this.sink.runtime({ status: 'starting', connected: false })
    const policy = CODEX_POLICY[this.mode]
    const config: Json = {
      // The user's `-c key=value` (account, `nx -- …`) first: they can't take Nexa's own server away.
      ...codexOverrides(this.options.extraArgs).config,
      ...(this.options.mcp ? codexMcpConfig(this.options.mcp, this.mode) : {}),
      ...codexMcpOffConfig(this.options.mcpOff),
    }
    const common: Json = {
      cwd: cliFolder(this.options.cwd),
      approvalPolicy: policy.approvalPolicy,
      sandbox: policy.sandbox,
      developerInstructions: this.options.instructions || null,
      ...(this.model ? { model: this.model } : {}),
      ...(Object.keys(config).length ? { config } : {}),
    }
    const response = this.options.resumeId
      ? await this.resume(common, this.options.resumeId).catch((error: unknown) => {
          throw heldElsewhere(error)
        })
      : await this.client.request('thread/start', common)
    const thread = isPlainObject(response.thread) ? response.thread : {}
    this.threadId = str(thread.id) ?? ''
    if (!this.threadId) throw new Error('Codex hat keinen Thread angelegt.')
    if (typeof response.model === 'string') this.model = response.model
    this.routes.add(this.threadId, this)
    this.sink.cliSession(this.threadId)
    this.sink.runtime({ status: 'idle', connected: true, model: this.model })
  }

  /** `thread/resume`, or `thread/fork` for a chat branched off another (up to its last turn). */
  private async resume(common: Json, threadId: string): Promise<Json> {
    const params: Json = {
      ...common,
      threadId,
      // A thread copied from another account: Codex doesn't know it by id yet (accounts/session-transfer.ts).
      ...(this.options.resumePath ? { path: this.options.resumePath } : {}),
      excludeTurns: true,
    }
    const fork = this.options.fork
    if (!fork) return this.client.request('thread/resume', params)
    if (!fork.at) return this.client.request('thread/fork', params)
    // A turn the thread doesn't know (the chat's last turn was another thread's): all of it, rather
    // than a chat that can't go on.
    return this.client.request('thread/fork', { ...params, lastTurnId: fork.at }).catch(() => this.client.request('thread/fork', params))
  }

  // ------------------------------------------------------------------------------------------
  // Commands from Nexa

  async send(input: RunInput): Promise<void> {
    const items: Json[] = [{ type: 'text', text: input.text, text_elements: [] }]
    for (const path of input.images ?? []) items.push({ type: 'localImage', path: this.options.cliPath?.(path) ?? path })
    if (/\$[\w.:-]/.test(input.text)) items.push(...skillInputs(input.text, await this.skills().catch(() => [])))
    if (this.turnId) {
      // A prompt while Codex works joins the running turn, at once (its `userMessage` item says so too).
      try {
        await this.client.request('turn/steer', { threadId: this.threadId, clientUserMessageId: input.id, input: items, expectedTurnId: this.turnId })
        this.sink.taken(input.id)
        return
      } catch (error) {
        // The turn ended meanwhile: the prompt starts the next one.
        if (this.turnId) throw error
      }
    }
    const params: Json = { threadId: this.threadId, clientUserMessageId: input.id, input: items }
    if (this.model) params.model = this.model
    if (this.effort) params.effort = this.effort
    // The thread's start knows only the sandbox's mode; added folders need the whole policy, once.
    if (this.modeChanged || (this.options.dirs?.length && !this.dirsSent)) {
      params.approvalPolicy = CODEX_POLICY[this.mode].approvalPolicy
      params.sandboxPolicy = sandboxPolicy(this.mode, cliFolder(this.options.cwd), this.options.dirs)
      this.modeChanged = false
      this.dirsSent = true
    }
    this.turnStartedAt = Date.now()
    this.sink.runtime({ status: 'running', turnStartedAt: this.turnStartedAt, error: undefined })
    try {
      const response = await this.client.request('turn/start', params)
      const turn = isPlainObject(response.turn) ? response.turn : {}
      this.turnId ??= str(turn.id) ?? null
      // A steer that came too late for its turn starts the next one: taken up all the same.
      this.sink.taken(input.id)
    } catch (error) {
      this.turnStartedAt = null
      this.sink.runtime({ status: 'idle', turnStartedAt: undefined })
      throw error
    }
  }

  /** `thread/compact/start` runs as a turn of its own: `turn/started`, a `contextCompaction` item, `turn/completed`. */
  async compact(): Promise<void> {
    if (this.turnId) throw new Error('Codex arbeitet gerade. Fasse den Kontext zusammen, wenn es fertig ist.')
    this.turnStartedAt = Date.now()
    this.sink.runtime({ status: 'running', turnStartedAt: this.turnStartedAt, error: undefined })
    try {
      await this.client.request('thread/compact/start', { threadId: this.threadId })
    } catch (error) {
      this.turnStartedAt = null
      this.sink.runtime({ status: 'idle', turnStartedAt: undefined })
      throw error
    }
  }

  async interrupt(): Promise<void> {
    if (!this.turnId) return
    await this.client.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId }).catch(() => undefined)
  }

  async respond(itemId: string, response: InteractionResponse): Promise<void> {
    const open = this.openRequests.get(itemId)
    if (!open) throw new Error('Die Frage ist nicht mehr offen.')
    this.openRequests.delete(itemId)
    this.client.respond(open.request.id, answerFor(open.request, response))
    this.sink.item({ ...open.item, state: 'answered', response })
    if (this.openRequests.size === 0 && this.turnId) this.sink.runtime({ status: 'running' })
  }

  async setModel(model: string | undefined, effort: string | undefined): Promise<void> {
    this.model = model || undefined
    this.effort = effort || undefined
  }

  async setPermissionMode(mode: PermissionMode): Promise<void> {
    this.mode = mode
    this.modeChanged = true
  }

  /**
   * Codex names no thread itself: the title comes from a thread of its own, and goes to this one as its
   * name, so Codex's own lists (`codex resume`, the IDE) show the same.
   */
  async title(prompt: string): Promise<string | null> {
    const title = await this.titleOf(prompt)
    if (title && this.threadId && !this.closed) {
      await this.client.request('thread/name/set', { threadId: this.threadId, name: title }).catch(() => undefined)
    }
    return title
  }

  /** The app-server's servers (one server for all threads of the account). */
  async mcpServers(): Promise<McpServerState[]> {
    return codexMcpServers(await this.client.request('mcpServerStatus/list', {}))
  }

  /** A thread takes its servers from the config it was started with: the next prompt resumes it anew. */
  async setMcpEnabled(): Promise<boolean> {
    return false
  }

  /** Through the thread, whose config named the server. */
  async readMcpResource(server: string, uri: string): Promise<unknown> {
    return this.client.request('mcpServer/resource/read', { threadId: this.threadId, server, uri })
  }

  async callMcpTool(server: string, tool: string, args: Record<string, unknown>): Promise<McpAppToolResult> {
    return appResultOf(await this.client.request('mcpServer/tool/call', { threadId: this.threadId, server, tool, arguments: args }))
  }

  async mcpToolUi(server: string, tool: string): Promise<McpToolUi | null> {
    const raw = await this.client.request('mcpServerStatus/list', { threadId: this.threadId, serverName: server, detail: 'toolsAndAuthOnly' })
    return codexToolUis(raw).get(server)?.tools.get(tool) ?? null
  }

  async stop(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (this.turnId) await this.interrupt()
    await this.client.request('thread/unsubscribe', { threadId: this.threadId }).catch(() => undefined)
    this.routes.remove(this)
    this.cancelOpen()
    this.sink.exited()
  }

  /** The app-server died: everything open ends. */
  serverExited(error?: string): void {
    if (this.closed) return
    this.closed = true
    this.cancelOpen()
    if (this.turnId && error) {
      this.sink.item({ kind: 'notice', id: randomUUID(), ts: Date.now(), provider: 'codex', level: 'error', text: 'Codex wurde unerwartet beendet', detail: error })
    }
    this.turnId = null
    this.sink.exited(error)
  }

  // ------------------------------------------------------------------------------------------
  // Notifications

  /** The agent item a notification of this thread belongs under, null on the main thread. */
  private parentFor(threadId: string): string | null {
    return threadId === this.threadId ? null : (this.children.get(threadId) ?? null)
  }

  notification(method: string, params: Json): void {
    const threadId = str(params.threadId) ?? this.threadId
    const parentId = this.parentFor(threadId)
    const isMain = parentId === null
    switch (method) {
      case 'turn/started': {
        const turn = isPlainObject(params.turn) ? params.turn : {}
        if (isMain) {
          this.turnId = str(turn.id) ?? this.turnId
          if (this.turnStartedAt === null) this.turnBase = this.threadTokens
          this.turnStartedAt ??= Date.now()
          this.sink.runtime({ status: 'running', turnStartedAt: this.turnStartedAt })
        } else this.setAgent(parentId, { status: 'running' })
        return
      }
      case 'turn/completed':
        return isMain ? this.onTurnCompleted(params) : this.onChildTurnCompleted(parentId, params)
      case 'item/started':
      case 'item/completed':
        if (isPlainObject(params.item)) this.onItem(params.item, parentId, method === 'item/completed')
        return
      case 'item/agentMessage/delta':
      case 'item/plan/delta':
        if (typeof params.itemId === 'string' && typeof params.delta === 'string') this.sink.delta(params.itemId, 'text', params.delta)
        return
      case 'item/mcpToolCall/progress': {
        const tool = typeof params.itemId === 'string' ? this.tools.get(params.itemId) : undefined
        const message = str(params.message)?.trim()
        if (tool?.kind === 'tool' && message && tool.status === 'running') this.putTool({ ...tool, progress: message })
        return
      }
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta':
        if (typeof params.itemId === 'string' && typeof params.delta === 'string') {
          if (!this.thinking.has(params.itemId)) {
            this.thinking.add(params.itemId)
            this.sink.item({ kind: 'thinking', id: params.itemId, ts: Date.now(), provider: 'codex', parentId, text: '', streaming: true })
          }
          this.sink.delta(params.itemId, 'text', params.delta)
        }
        return
      case 'item/commandExecution/outputDelta':
        if (typeof params.itemId === 'string' && typeof params.delta === 'string') this.sink.delta(params.itemId, 'output', params.delta)
        return
      case 'turn/plan/updated': {
        const plan = Array.isArray(params.plan) ? params.plan.filter(isPlainObject) : []
        this.sink.item({
          kind: 'todo',
          id: `todo:${parentId ?? 'main'}`,
          ts: Date.now(),
          provider: 'codex',
          parentId,
          explanation: str(params.explanation),
          entries: plan.map((p) => ({
            text: str(p.step) ?? '',
            status: p.status === 'completed' ? 'completed' : p.status === 'inProgress' ? 'in_progress' : 'pending',
          })),
        })
        return
      }
      case 'thread/tokenUsage/updated': {
        if (!isMain || !isPlainObject(params.tokenUsage)) return
        const usage = params.tokenUsage
        const last = isPlainObject(usage.last) ? usage.last : {}
        const input = typeof last.inputTokens === 'number' ? last.inputTokens : 0
        const output = typeof last.outputTokens === 'number' ? last.outputTokens : 0
        this.lastTokens = { input, output }
        const total = tokenCountOf(usage.total)
        if (total) {
          // A turn that began before the thread's first count (a resumed thread): it stood at the total
          // before this request.
          if (this.turnStartedAt !== null && !this.turnBase) this.turnBase = subtractTokens(total, tokenCountOf(last) ?? { input: 0, cached: 0, output: 0 })
          this.threadTokens = total
        }
        // The compaction itself reports a request without tokens.
        if (input + output > 0) this.contextUsed = input + output
        if (typeof usage.modelContextWindow === 'number') this.sink.runtime({ context: { used: input + output, window: usage.modelContextWindow } })
        return
      }
      case 'error': {
        const error = isPlainObject(params.error) ? params.error : {}
        const message = str(error.message) ?? 'Unbekannter Fehler'
        this.sink.item({
          kind: 'notice',
          id: params.willRetry === true ? 'codex:retry' : randomUUID(),
          ts: Date.now(),
          provider: 'codex',
          parentId,
          level: params.willRetry === true ? 'warning' : 'error',
          text: params.willRetry === true ? 'Fehler, Codex versucht es erneut' : message,
          detail: params.willRetry === true ? message : str(error.additionalDetails),
        })
        return
      }
      case 'serverRequest/resolved': {
        let gone = false
        for (const [id, open] of this.openRequests) {
          if (String(open.request.id) !== String(params.requestId)) continue
          this.openRequests.delete(id)
          this.sink.item({ ...open.item, state: 'cancelled' })
          gone = true
        }
        // As after an answer: the turn goes on, the chat no longer waits for the user.
        if (gone && this.openRequests.size === 0 && this.turnId) this.sink.runtime({ status: 'running' })
        return
      }
      case 'thread/compacted':
        if (!this.compactionItems) this.sink.item(compactionNotice({ id: randomUUID(), ts: Date.now(), provider: 'codex', parentId }, {}))
        return
      case 'model/rerouted':
        if (typeof params.toModel === 'string') {
          this.model = params.toModel
          this.sink.runtime({ model: this.model })
        }
        return
    }
  }

  private onItem(item: Json, parentId: string | null, completed: boolean): void {
    const id = str(item.id)
    if (!id) return
    const now = Date.now()
    const startedAt = typeof item.startedAtMs === 'number' ? item.startedAtMs : now
    const endedAt = completed ? (typeof item.completedAtMs === 'number' ? item.completedAtMs : now) : undefined
    const base = { id, ts: startedAt, provider: 'codex' as const, parentId }
    switch (item.type) {
      case 'userMessage': {
        // Nexa's prompts are in the chat already; `clientId` is the id of their item.
        const prompt = str(item.clientId)
        if (prompt) this.sink.taken(prompt)
        return
      }
      case 'reasoning': {
        const text = reasoningText(item)
        if (!completed || !text.trim()) {
          if (completed && this.thinking.has(id)) this.sink.item({ ...base, kind: 'thinking', text, streaming: false })
          return
        }
        this.thinking.add(id)
        this.sink.item({ ...base, kind: 'thinking', text, streaming: false })
        return
      }
      case 'collabAgentToolCall':
        return this.onCollab(item, parentId, completed, startedAt, endedAt)
      case 'subAgentActivity': {
        const agentId = this.children.get(str(item.agentThreadId) ?? '')
        if (!agentId) return
        const status: AgentStatus | null = item.kind === 'completed' ? 'done' : item.kind === 'interrupted' ? 'stopped' : item.kind === 'started' ? 'running' : null
        if (status) this.setAgent(agentId, { status, ...(status !== 'running' ? { endedAt: now, activity: undefined } : {}) })
        return
      }
      case 'contextCompaction': {
        this.compactionItems = true
        // A subagent's thread compacts too; only the main thread's shows under the chat and has a size.
        if (!completed) {
          if (parentId) return
          this.compacting ??= { since: startedAt, before: this.contextUsed }
          this.sink.runtime({ compactingSince: this.compacting.since })
          return
        }
        const before = parentId ? undefined : (this.compacting?.before ?? this.contextUsed)
        this.sink.item(compactionNotice(base, { before, durationMs: endedAt !== undefined ? endedAt - startedAt : undefined }))
        if (!parentId) this.endCompacting()
        return
      }
    }
    const view = codexItem(item, parentId, completed, now)
    if (view?.kind === 'tool') this.putTool(view)
    else if (view) this.sink.item(view)
  }

  private putTool(tool: ToolItem): void {
    const previous = this.tools.get(tool.id)
    const next: ToolItem = previous?.kind === 'tool' ? { ...previous, ...tool, output: tool.output ?? previous.output } : tool
    this.tools.set(tool.id, next)
    this.sink.item(next)
    if (!previous && tool.parentId) this.bumpAgent(tool.parentId, tool.title + (tool.detail ? ` · ${tool.detail}` : ''))
  }

  private onCollab(item: Json, parentId: string | null, completed: boolean, startedAt: number, endedAt: number | undefined): void {
    const id = str(item.id) ?? randomUUID()
    const tool = str(item.tool) ?? ''
    const receivers = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.filter((t): t is string => typeof t === 'string') : []
    const states = isPlainObject(item.agentsStates) ? item.agentsStates : {}
    if (tool === 'spawnAgent') {
      const previous = this.tools.get(id)
      const prompt = str(item.prompt)
      const agent: AgentItem = {
        kind: 'agent',
        id,
        ts: startedAt,
        provider: 'codex',
        parentId,
        agentType: 'Codex-Agent',
        description: prompt ? firstLine(prompt, 70) : 'Subagent',
        prompt,
        model: str(item.model),
        status: previous?.kind === 'agent' ? previous.status : 'running',
        toolCount: previous?.kind === 'agent' ? previous.toolCount : 0,
        activity: previous?.kind === 'agent' ? previous.activity : undefined,
        startedAt,
      }
      if (completed && item.status === 'failed') agent.status = 'error'
      this.tools.set(id, agent)
      this.sink.item(agent)
      for (const thread of receivers) {
        this.children.set(thread, id)
        this.routes.add(thread, this)
      }
    } else {
      this.putTool({
        id,
        ts: startedAt,
        provider: 'codex',
        parentId,
        kind: 'tool',
        tool: 'other',
        name: tool,
        title: COLLAB_TITLES[tool] ?? tool,
        detail: str(item.prompt) ? firstLine(str(item.prompt) ?? '', 120) : undefined,
        status: completed ? (item.status === 'failed' ? 'error' : 'done') : 'running',
        startedAt,
        endedAt,
      })
    }
    // What the tool knows of the agents' states.
    for (const [thread, raw] of Object.entries(states)) {
      const agentId = this.children.get(thread)
      if (!agentId || !isPlainObject(raw)) continue
      const status = agentStatusOf(raw.status)
      if (!status) continue
      this.setAgent(agentId, {
        status,
        ...(status !== 'running' ? { endedAt: Date.now(), activity: undefined } : {}),
        ...(typeof raw.message === 'string' && status !== 'running' ? { result: raw.message } : {}),
      })
    }
  }

  private setAgent(agentId: string, patch: Partial<AgentItem>): void {
    const agent = this.tools.get(agentId)
    if (agent?.kind !== 'agent') return
    const next: AgentItem = { ...agent, ...patch }
    this.tools.set(agentId, next)
    this.sink.item(next)
  }

  private bumpAgent(agentId: string, activity: string): void {
    const agent = this.tools.get(agentId)
    if (agent?.kind !== 'agent') return
    this.setAgent(agentId, { activity, toolCount: (agent.toolCount ?? 0) + 1 })
  }

  private onChildTurnCompleted(agentId: string, params: Json): void {
    const turn = isPlainObject(params.turn) ? params.turn : {}
    const status: AgentStatus = turn.status === 'failed' ? 'error' : turn.status === 'interrupted' ? 'stopped' : 'done'
    const items = Array.isArray(turn.items) ? turn.items.filter(isPlainObject) : []
    const final = items.reverse().find((i) => i.type === 'agentMessage' && typeof i.text === 'string')
    this.setAgent(agentId, { status, endedAt: Date.now(), activity: undefined, ...(final ? { result: final.text as string } : {}) })
  }

  private onTurnCompleted(params: Json): void {
    const turn = isPlainObject(params.turn) ? params.turn : {}
    const own = this.threadTokens && this.turnBase ? subtractTokens(this.threadTokens, this.turnBase) : null
    const tokens: Partial<TurnItem> = own
      ? { inputTokens: own.input || undefined, outputTokens: own.output || undefined, ...(own.input ? { cacheReadTokens: own.cached } : {}) }
      : { inputTokens: this.lastTokens?.input, outputTokens: this.lastTokens?.output }
    this.turnBase = null
    const item = codexTurnItem(turn, { ...tokens, model: this.model })
    item.durationMs ??= this.turnStartedAt ? Date.now() - this.turnStartedAt : undefined
    this.cancelOpen()
    this.finishRunning(item.status === 'interrupted')
    this.sink.item(item)
    this.turnId = null
    this.turnStartedAt = null
    this.compacting = null
    this.sink.runtime({ status: 'idle', turnStartedAt: undefined, compactingSince: undefined, model: this.model })
  }

  private endCompacting(): void {
    if (!this.compacting) return
    this.compacting = null
    this.sink.runtime({ compactingSince: undefined })
  }

  private finishRunning(interrupted: boolean): void {
    const now = Date.now()
    for (const [id, tool] of this.tools) {
      if (tool.kind === 'tool' && tool.status === 'running') {
        const next: ToolItem = { ...tool, status: interrupted ? 'denied' : 'done', endedAt: now }
        this.tools.set(id, next)
        this.sink.item(next)
      }
    }
  }

  private cancelOpen(): void {
    for (const [, open] of this.openRequests) {
      this.client.respondError(open.request.id, 'abgebrochen')
      this.sink.item({ ...open.item, state: 'cancelled' })
    }
    this.openRequests.clear()
  }

  // ------------------------------------------------------------------------------------------
  // Requests of the server

  request(request: CodexServerRequest): void {
    const p = request.params
    const threadId = str(p.threadId) ?? this.threadId
    const parentId = this.parentFor(threadId)
    const toolItemId = str(p.itemId)
    let interaction: InteractionRequest | null = null
    switch (request.method) {
      case 'item/commandExecution/requestApproval': {
        const decisions = Array.isArray(p.availableDecisions) ? p.availableDecisions : null
        const options: PermissionOption[] = [{ id: 'allow', label: 'Erlauben' }]
        if (!decisions || decisions.includes('acceptForSession')) options.push({ id: 'allow-session', label: 'Für diesen Chat erlauben' })
        options.push({ id: 'deny', label: 'Ablehnen' })
        interaction = {
          type: 'permission',
          toolName: 'commandExecution',
          title: p.kind === 'network' ? 'Netzwerkzugriff' : 'Befehl ausführen',
          detail: p.command ? commandView(String(p.command), p.commandActions).command : undefined,
          reason: str(p.reason),
          description: str(p.cwd),
          options,
        }
        break
      }
      case 'item/fileChange/requestApproval': {
        const tool = toolItemId ? this.tools.get(toolItemId) : undefined
        interaction = {
          type: 'permission',
          toolName: 'fileChange',
          title: 'Dateien ändern',
          reason: str(p.reason),
          detail: str(p.grantRoot),
          changes: tool?.kind === 'tool' ? tool.changes : undefined,
          options: [
            { id: 'allow', label: 'Erlauben' },
            { id: 'allow-session', label: 'Für diesen Chat erlauben' },
            { id: 'deny', label: 'Ablehnen' },
          ],
        }
        break
      }
      case 'item/permissions/requestApproval':
        interaction = {
          type: 'permission',
          toolName: 'permissions',
          title: 'Zusätzliche Rechte',
          reason: str(p.reason),
          detail: str(p.cwd),
          input: p.permissions,
          options: [
            { id: 'allow', label: 'Für diesen Turn erlauben' },
            { id: 'allow-session', label: 'Für diesen Chat erlauben' },
            { id: 'deny', label: 'Ablehnen' },
          ],
        }
        break
      case 'item/tool/requestUserInput': {
        const questions = Array.isArray(p.questions) ? p.questions.filter(isPlainObject) : []
        interaction = {
          type: 'question',
          questions: questions.map((q) => ({
            id: str(q.id) ?? randomUUID(),
            header: str(q.header) ?? '',
            question: str(q.question) ?? '',
            multiSelect: false,
            allowOther: q.isOther === true || !Array.isArray(q.options) || q.options.length === 0,
            secret: q.isSecret === true,
            options: (Array.isArray(q.options) ? q.options.filter(isPlainObject) : []).map((o) => ({ label: str(o.label) ?? '', description: str(o.description) })),
          })),
        }
        break
      }
      case 'mcpServer/elicitation/request':
        interaction = {
          type: 'elicitation',
          server: str(p.serverName) ?? 'MCP',
          message: str(p.message) ?? '',
          schema: isPlainObject(p.requestedSchema) ? p.requestedSchema : undefined,
          url: str(p.url),
        }
        break
    }
    if (!interaction) {
      this.client.respondError(request.id, 'Wird von Nexa nicht unterstützt.')
      return
    }
    const item: InteractionItem = {
      kind: 'interaction',
      // Not the request's id: every app-server process counts them from 0 again, so after a restart the
      // resumed thread's first question would take the id of one answered long ago and replace that
      // card far up the chat, while the tool it asks about hides at the end.
      id: `interaction:${randomUUID()}`,
      ts: Date.now(),
      provider: 'codex',
      parentId,
      request: interaction,
      state: 'pending',
      toolItemId,
    }
    this.openRequests.set(item.id, { request, item })
    this.sink.item(item)
    this.sink.runtime({ status: 'waiting' })
  }
}

function answerFor(request: CodexServerRequest, response: InteractionResponse): Json {
  switch (request.method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval': {
      const decision = response.type === 'permission' ? response.decision : 'deny'
      return { decision: decision === 'allow' ? 'accept' : decision === 'allow-session' ? 'acceptForSession' : 'decline' }
    }
    case 'item/permissions/requestApproval': {
      const decision = response.type === 'permission' ? response.decision : 'deny'
      if (decision === 'deny') return { permissions: {}, scope: 'turn' }
      const requested = isPlainObject(request.params.permissions) ? request.params.permissions : {}
      const granted: Json = {}
      if (requested.network) granted.network = requested.network
      if (requested.fileSystem) granted.fileSystem = requested.fileSystem
      return { permissions: granted, scope: decision === 'allow-session' ? 'session' : 'turn' }
    }
    case 'item/tool/requestUserInput': {
      const answers: Json = {}
      if (response.type === 'question') for (const [id, values] of Object.entries(response.answers)) answers[id] = { answers: values }
      return { answers }
    }
    case 'mcpServer/elicitation/request':
      return response.type === 'elicitation'
        ? { action: response.action, content: response.content ?? null, _meta: null }
        : { action: 'cancel', content: null, _meta: null }
  }
  return {}
}

interface TokenCount {
  input: number
  /** Of `input`: read from the prompt cache. */
  cached: number
  output: number
}

/** A token count of Codex (`TokenUsageBreakdown`); null when it isn't one. */
function tokenCountOf(value: unknown): TokenCount | null {
  if (!isPlainObject(value) || typeof value.inputTokens !== 'number') return null
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return { input: num(value.inputTokens), cached: num(value.cachedInputTokens), output: num(value.outputTokens) }
}

function subtractTokens(a: TokenCount, b: TokenCount): TokenCount {
  return { input: Math.max(0, a.input - b.input), cached: Math.max(0, a.cached - b.cached), output: Math.max(0, a.output - b.output) }
}
