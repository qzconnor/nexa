import { randomUUID } from 'node:crypto'
import { readdir, readFile, rm, rmdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { systemAccountId } from '@shared/accounts'
import { artifactChatMap, artifactLinks, type ArtifactMentions } from '@shared/artifacts'
import type { CliConfigTarget } from '@shared/cli-config'
import { folderKey, inFolder, movedPath } from '@shared/folders'
import {
  PROVIDER_IDS,
  type AgentItem,
  type ChatItem,
  type ChatOrigin,
  type ContextDetail,
  type FormRequest,
  type InteractionItem,
  type InteractionRequest,
  type InteractionResponse,
  type NoticeItem,
  type ProviderId,
  type SessionEvent,
  type SessionResume,
  type SessionRuntime,
  type SessionStatus,
  type TodoEntry,
  type ToolItem,
  type TurnItem,
  type UserItem,
  isUnread,
  turnContextOf,
} from '@shared/chat'
import { chatMarkdown, lastAnswer, markdownFileName, turnAnswer } from '@shared/chat-markdown'
import { sourceKey } from '@shared/usage-sources'
import type { UsageContext, UsageRecord, UsageRecordsQuery, UsageRecordsResult, UsageSourceItem, UsageSourceItemsQuery } from '@shared/usage-stats'
import { DEFAULT_CONTINUE_PROMPT } from '@shared/defaults'
import type { ChatChanges, RewindPreview, RewindResult } from '@shared/checkpoints'
import { writtenFiles } from '@shared/file-touches'
import type { FileDiff, WorktreeBaseChoice } from '@shared/files'
import { inboxEntries, type InboxEntry } from '@shared/inbox'
import type { McpAppRef, McpAppToolResult } from '@shared/mcp-apps'
import { nexaCategoryOn, nexaToolOn } from '@shared/nexa-tools'
import { enabledProviders, PROVIDERS, supportedMode } from '@shared/providers'
import { redactSecrets } from '@shared/redact'
import { cleanBookmarks } from '@shared/bookmarks'
import { isUserPrompt, type HelperLink, type HelperReportRef } from '@shared/team'
import { MAX_TEAM_CHAIN } from './team-reports'
import { cleanTags } from '@shared/session-tags'
import { wslLocation } from '@shared/wsl'
import { plainOutput } from '@shared/terminal'
import type {
  AppSettings,
  CliLink,
  FileEditHit,
  McpAuthStart,
  McpServerInfo,
  PluginInfo,
  Project,
  SendInput,
  SessionCreateInput,
  SessionDetail,
  SessionMeta,
  SessionMoveInput,
  SessionRemoveResult,
  SessionSearchHit,
  SessionStorage,
  SessionUpdateInput,
  ShellOutput,
  SideAnswer,
  ToolSettings,
  UsageDay,
  UsageStats,
  UsageWindow,
} from '@shared/types'
import { firstLine, searchTerms } from '@shared/utils'
import type { AccountService } from '../accounts/account-service'
import { emptyMergeLog, memoryLabel, mergeFolder } from '../accounts/claude-merge'
import { claudePaths, claudeProjectKey, codexPaths } from '../accounts/cli-files'
import { claudeSessionFiles, codexRollouts, codexThreadFiles, diskSize, antigravityResumable, antigravitySessionFiles } from '../accounts/conversation-files'
import { relocateClaudeSession } from '../accounts/session-move'
import { copyClaudeSession, copyCodexThread, ensureClaudeSession, ensureCodexThread, findClaudeTranscript, findCodexRollout } from '../accounts/session-transfer'
import type { Checkpoints } from '../files/checkpoints'
import type { GitService } from '../files/git-service'
import { readClaudeChat, readClaudeChatSince } from '../import/claude-sessions'
import { readJsonGuardedSync, writeJsonAtomic } from '../lib/json-file'
import { pool } from '../lib/pool'
import { TypedEmitter } from '../lib/typed-emitter'
import { McpCallLog } from '../mcp/call-log'
import type { NexaMcpServer } from '../mcp/mcp-server'
import { nexaToolsOn, type NexaToolGrant } from '../mcp/tool-grant'
import { claudeOpenElsewhere } from '../providers/claude/claude-presence'
import { copyConversation, conversationMtime } from '../providers/antigravity/antigravity-conversations'
import { forkPoint } from '../providers/claude/claude-transcript'
import { codexTurnsFromOutside } from '../providers/codex/codex-items'
import type { AgentRun, RunOptions, RunSink } from '../providers/provider'
import { wslDistro, wslPathsOf, wslShellLaunch } from '../wsl/wsl'
import { itemOnHost, wslRunOptions } from '../wsl/wsl-run'
import { folderPromptText } from './folder-prompts'
import { AFTER_SHELL_MESSAGE, chatMessage, chatRefContext, handoffContext, mcpAppContext, rewindContext, sessionInstructions, teamMessage, teamModeContext, undeliveredContext, userShellContext } from './instructions'
import type { ProjectService } from './project-service'
import type { ProviderService } from './provider-service'
import { chatTexts, findInChat, type ChatText } from './session-search'
import { migrateSessionMeta } from './provider-migration'
import { TranscriptStore } from './transcript-store'
import { contextOfChat, digestChat, type CountedContext, type DigestChat } from './usage-digest'
import { shellLaunch, UserShells, type ShellLaunch } from './user-shells'

interface SessionState {
  meta: SessionMeta
  items: ChatItem[] | null
  /** While the chat is read (an imported one is built from Claude Code's transcript the first time). */
  loading: Promise<ChatItem[]> | null
  index: Map<string, number>
  runtime: SessionRuntime
  run: AgentRun | null
  runProvider: ProviderId | null
  /** The account the run was started with. */
  runAccount: string | null
  /** Counts the starts of a run: reports of an older run don't change the runtime any more. */
  generation: number
  starting: Promise<AgentRun> | null
  /**
   * Prompts on their way to the CLI (`send`: its start, the checkpoint before it): the chat is at work
   * already, so that nothing ends its run in between and the prompt goes nowhere.
   */
  sending?: number
  mcpToken: string | null
  /** The CLI takes a change only at its start (Codex's MCP servers): it ends after the turn that runs. */
  restartAfterTurn?: boolean
  /** Each CLI's conversation file as last read for what came from outside (its mtime): unchanged, it isn't read again. */
  syncedMtime?: Partial<Record<ProviderId, number>>
  /** Where Codex keeps the chat's thread (`key`: its folder and id), and when that was looked up. */
  rollout?: { key: string; path: string | null; at: number }
  /** While one look at the transcript runs, the next asks for the same. */
  syncing?: Promise<number>
  /** Ends an idle run (`releaseWhenIdle`). */
  releaseTimer?: ReturnType<typeof setTimeout>
  /** The last turns taken in from outside: their note, how many prompts it counts, their last item. */
  outside?: { provider: ProviderId; noticeId: string; prompts: number; lastId: string }
  /**
   * How many messages between chats led here since the user last wrote in one of them: the user's own
   * prompt sets it to 0, a message from another chat to one more than that chat's.
   */
  chatChain?: number
  /** A helper whose first message is on its way (`newFromChat` counts it). */
  starts?: boolean
  /** What its CLI was last told about „Team“ or „Allein“ (`teamModeContext`); missing: nothing. */
  teamTold?: { provider: ProviderId; on: boolean }
  /** What pages of MCP tools want the agent to know with the next prompt, by their tool item (`setMcpAppContext`). */
  appContexts?: Map<string, { tool: string; text: string }>
  /**
   * Pictures of prompts taken back from the queue (`withdrawQueued`), by `folderKey`: no prompt holds
   * them any more, but the composer of the device that took them back still fetches them (`promptImage`).
   */
  recalledImages?: Set<string>
}

/** A chat as `checkChats` found it. */
export interface ChatCheck {
  id: string
  title: string
  archived: boolean
  folder: string
  folderExists: boolean
  /**
   * Claude Code's transcript: where Claude Code looks for it, and, when it isn't there, where it lies
   * (null: nowhere); `repaired` once it moved there, `error` when that failed.
   */
  transcript?: { expected: string; found?: string | null; repaired?: boolean; error?: string }
}

/**
 * What became of a chat's memory of Claude Code as it moved (`takeMemory`): copied or moved, with the
 * files the new folder has differently (`conflicts`, left where they were; memory files come along under
 * another name, `renamed`); or it stayed, as other chats or sessions work in the old folder.
 */
export type MemoryTaken =
  | { mode: 'copy' | 'move'; files: number; conflicts: string[]; renamed: [file: string, name: string][] }
  | { mode: 'stayed'; chats: number; transcripts: number }

/** A chat as the agents of other chats see it (Nexa's chat tools, mcp/chat-tools.ts). */
export interface PeerChat {
  id: string
  title: string
  provider: ProviderId
  projectId: string
  project: string
  /** The folder its agent works in. */
  folder: string
  status: SessionRuntime['status']
  updatedAt: number
  archived: boolean
  /** The chat it helps (shared/team.ts). */
  helperOf?: string
}

/** Who a prompt is from when the user didn't write it: another chat's agent, or Nexa about a coordinator's helpers. */
export interface PromptSource {
  origin?: ChatOrigin
  reports?: HelperReportRef[]
  /** Its place in a chain of messages between chats (`SessionState.chatChain`). */
  chain: number
}

interface Events extends Record<string, unknown[]> {
  changed: [SessionMeta[]]
  event: [SessionEvent]
  /** A tool item of a run came or changed; `cwd`: the project's folder (for the file panel's activity). */
  tool: [sessionId: string, item: ToolItem, cwd: string]
  /** A run's turn ended: no shell command of it runs any more. */
  turnEnded: [sessionId: string]
  /** A run needs the user: its turn ended, it asks something, or it stopped at a limit (notifications). */
  attention: [sessionId: string, attention: Attention]
  /** The chat's work ended without a result: stopped by the user, or with its CLI (`error`: which failed). */
  ended: [sessionId: string, error: string | null]
}

/** Why a chat's run needs the user now; only from Nexa's own runs, never from what came from outside. */
export type Attention =
  | {
      kind: 'done'
      provider: ProviderId
      /** The account the turn ran with. */
      accountId: string
      /** How long the agent worked on the turn (ms). */
      busyMs: number
      /** What it said last in the turn, if anything. */
      answer: string | null
      /** The turn failed with this. */
      error?: string
    }
  | { kind: 'limit'; provider: ProviderId; accountId: string; message: string | null }
  /** `itemId`: the question's item, whose `state` says when it is answered or void. */
  | { kind: 'input'; provider: ProviderId; request: InteractionRequest; itemId: string }

/** Where one deletion or size count looks for conversation files; Codex's folders are read once each. */
interface ConversationLookup {
  /** Also in Claude Code's other project folders (for deleting; sizes take the direct path only). */
  search: boolean
  codex(configDir: string): Promise<Map<string, string[]>>
}

function conversationLookup(search: boolean): ConversationLookup {
  const indexes = new Map<string, Promise<Map<string, string[]>>>()
  return {
    search,
    codex(configDir) {
      const key = folderKey(configDir)
      let index = indexes.get(key)
      if (!index) indexes.set(key, (index = codexRollouts(configDir)))
      return index
    },
  }
}

/** The detail of a rewind's note: how many files, and how many of them it couldn't write. */
function rewindDetail(files: number, failed: number): string {
  const done = files === 1 ? '1 Datei' : `${files} Dateien`
  return failed ? `${done}, ${failed} ließen sich nicht schreiben` : done
}

/** The main thread's todo list as the chat shows it, for a run to go on from (`RunOptions.todos`). */
function mainTodos(items: readonly ChatItem[] | null | undefined): TodoEntry[] | undefined {
  const todo = items?.findLast((item) => item.kind === 'todo' && item.id === 'todo:main')
  return todo?.kind === 'todo' ? todo.entries : undefined
}

/** The chat's agents, for one that a run resumes (`RunOptions.agents`). */
function chatAgents(items: readonly ChatItem[] | null | undefined): AgentItem[] | undefined {
  const agents = items?.filter((item): item is AgentItem => item.kind === 'agent')
  return agents?.length ? agents : undefined
}

/**
 * Whether `next` only moves the live progress of `prev` on (a subagent's current step, a tool's
 * progress line): the chat shows it, the transcript skips it, since a subagent reports every step
 * and each would write the whole item again. Its next real change (status, result) is written.
 */
function progressOnly(prev: ChatItem, next: ChatItem): boolean {
  if (prev.kind === 'agent' && next.kind === 'agent') {
    const { activity: _a, toolCount: _c, ...a } = prev
    const { activity: _b, toolCount: _d, ...b } = next
    return isDeepStrictEqual(a, b)
  }
  if (prev.kind === 'tool' && next.kind === 'tool') {
    const { progress: _a, ...a } = prev
    const { progress: _b, ...b } = next
    return isDeepStrictEqual(a, b)
  }
  return false
}

/** What the chats' worktrees take of git. */
export type WorktreeGit = Pick<GitService, 'addWorktree' | 'removeWorktree'>

/** What another chat's agent starts a chat with (`newFromChat`). */
export interface NewChatInput {
  provider: ProviderId
  text: string
  title?: string
  helper?: boolean
  worktree?: boolean
}

/**
 * The most used limit window of an account (percent). Windows of single models count only when there are
 * no others, and then the least used: another of its models may still be free.
 */
function usedPercent(windows: readonly UsageWindow[]): number {
  const now = Date.now()
  const current = windows.filter((w) => !w.resetsAt || w.resetsAt > now)
  const general = current.filter((w) => !w.models?.length)
  if (general.length) return Math.max(...general.map((w) => w.usedPercent))
  return current.length ? Math.min(...current.map((w) => w.usedPercent)) : 0
}

/** A helper's worktree by its title, so that its branch says whose it is; never one there is already. */
function helperWorktreeName(title: string | undefined): string {
  const slug = (title ?? '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '')
  return `${slug || 'helper'}-${randomUUID().slice(0, 4)}`
}

const IDLE: SessionRuntime = { status: 'idle', connected: false }
/**
 * How long a Codex run stays idle before it lets go of its thread. Codex's server keeps it loaded
 * another minute after that, so the TUI can open the chat about two minutes after Nexa's last turn.
 */
const CODEX_RELEASE_MS = 60_000
/** Chats a search returns at most; with more, another word narrows it down better than scrolling. */
const MAX_SEARCH_HITS = 200
/** The tool name of the commands the user runs with `!`: Nexa's, no CLI's. */
const USER_SHELL_TOOL = 'NexaShell'
/** Output of a `!` command the chat keeps: its end (a server logging for hours would fill the transcript). */
const MAX_USER_SHELL_OUTPUT = 100_000
/**
 * How long a prompt waits for the checkpoint before it: the next ones take a moment, the first one
 * of a big folder longer; past this the prompt goes and the checkpoint is taken while the agent starts.
 */
const CHECKPOINT_WAIT_MS = 5_000

/**
 * The chat was stopped, restarted or deleted while its CLI started or a prompt was on its way: that run
 * is ended, and the prompt didn't reach it.
 */
class RunCancelled extends Error {
  constructor() {
    super('Der Chat wurde angehalten, bevor seine CLI den Prompt bekam.')
  }
}
/** The pictures of prompts another device's window may fetch, and how big. */
const PROMPT_IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' }
const MAX_PROMPT_IMAGE_BYTES = 20 * 1024 * 1024
/**
 * Messages between chats in a row without the user: enough for asking, answering and a few rounds of
 * review, while two agents that keep answering each other stop before they use up the limits.
 */
export const MAX_CHAT_CHAIN = 10
/** The longest the other chats stay paused (`pauseOthers`): a holder that forgets doesn't keep them for good. */
const PAUSE_MS = 60 * 60 * 1000

/**
 * The sessions of all projects: their chat (kept by TranscriptStore), the run of the CLI that
 * answers, and moving a session between CLIs and accounts. A session's CLI starts with its first
 * prompt and resumes its own conversation afterwards; a CLI joining later gets what it missed as
 * context. Another account of the same CLI gets a copy of the conversation's files.
 */
export class SessionService extends TypedEmitter<Events> {
  private readonly file: string
  private readonly store: TranscriptStore
  private readonly sessions = new Map<string, SessionState>()
  /** The commands the user runs with `!` in the composer. */
  private readonly userShells = new UserShells()
  /** Forms of `ask_user` waiting for the user, by the id of their item: Nexa asks them, not a CLI. */
  private readonly asks = new Map<string, { sessionId: string; settle: (response: InteractionResponse | null) => void }>()
  /**
   * Per chat, what ends the calls of Nexa's tools that wait (a notification's buttons, the browser
   * while the user has it) once its turn is stopped or its CLI ends (`callSignal`). The CLI may not say
   * that it gave up on them: Codex is stopped by Nexa, and nothing guarantees a `notifications/cancelled`.
   */
  private readonly callStops = new Map<string, AbortController>()
  /** The prompts and answers of every chat for the search, by session, while `stamp` says the chat is unchanged. */
  private readonly searchCache = new Map<string, { stamp: string; texts: Promise<ChatText[]> }>()
  /** The artifacts each saved chat names, by session, while `stamp` says it is unchanged. */
  private readonly artifactCache = new Map<string, { stamp: string; mentions: Promise<ArtifactMentions> }>()
  private readonly writtenCache = new Map<string, { stamp: string; files: Promise<Map<string, number>> }>()
  /**
   * The turns of each saved chat for the usage (`stats`), while its `updatedAt` is the same: every look
   * at Settings › Usage read and parsed the transcripts of all chats of the last 30 days again.
   */
  private readonly turnsCache = new Map<string, { updatedAt: number; turns: TurnItem[] }>()
  /** The usage page's records of each chat, until it changes (`length`: of an open chat's items). */
  private readonly digestCache = new Map<string, { updatedAt: number; length: number; records: UsageRecord[] }>()
  /** The pause one chat's agent holds over the others (`pauseOthers`); `interrupted`: chats cut off mid-turn. */
  private paused: { by: string; title: string; until: number; interrupted: Set<string> } | null = null
  /** Work for after a chat's turn, by session (`afterTurn`). */
  private readonly afterTurnTasks = new Map<string, { label: string; task: () => Promise<void>; whenStopped?: () => Promise<void> }[]>()
  /** Helpers being started, by coordinator. */
  private readonly startingHelpers = new Map<string, number>()
  /** Chats whose `turnOver` runs. */
  private readonly turningOver = new Set<string>()
  private saveTimer: NodeJS.Timeout | null = null
  /** The save of `sessions.json` under way; one at a time, so that an older one never lands last. */
  private saving: Promise<void> = Promise.resolve()

  constructor(
    dataDir: string,
    private readonly projects: ProjectService,
    private readonly providers: ProviderService,
    private readonly accounts: AccountService,
    private readonly mcp: NexaMcpServer,
    private readonly settings: () => AppSettings,
    /** Which of Nexa's MCP tools a run uses without asking (mcp/nexa-tools.ts). */
    private readonly toolGrant: (tools: ToolSettings) => NexaToolGrant,
    /** Moves a file or folder into the recycle bin (Electron's shell, a fake in tests). */
    private readonly trash: (path: string) => Promise<void>,
    /** Makes and removes the chats' worktrees; without it there are none. */
    private readonly git: WorktreeGit | null = null,
    /** What each prompt changed in the chat's folders; without it nothing is kept. */
    private readonly checkpoints: Checkpoints | null = null,
  ) {
    super()
    this.file = join(dataDir, 'sessions.json')
    this.store = new TranscriptStore(dataDir)
    const saved = readJsonGuardedSync<{ sessions?: SessionMeta[] }>(this.file)
    // Chats of a CLI that is gone go on with the default one; the file has it from the next save.
    const fallback = this.settings().defaults.provider
    for (const meta of Array.isArray(saved?.sessions) ? saved.sessions : []) {
      this.sessions.set(meta.id, this.state(migrateSessionMeta({ ...meta, cli: meta.cli ?? {} }, fallback)))
    }
  }

  private state(meta: SessionMeta): SessionState {
    const runtime: SessionRuntime = { ...IDLE, ...(meta.context ? { context: meta.context } : {}) }
    return { meta, items: null, loading: null, index: new Map(), runtime, run: null, runProvider: null, runAccount: null, generation: 0, starting: null, mcpToken: null }
  }

  /**
   * The runtime of a chat whose CLI is gone: at rest, with the context as last counted, where else it
   * is open and when it goes on after a limit.
   */
  private atRest(s: SessionState, patch: Partial<SessionRuntime> = {}): SessionRuntime {
    const { context, openElsewhere, resume } = s.runtime
    return { ...IDLE, ...(context ? { context } : {}), ...(openElsewhere ? { openElsewhere } : {}), ...(resume ? { resume } : {}), ...patch }
  }

  /** The folder a session's agent works in: its own folder in the project, else the project's. */
  private cwdOf(meta: SessionMeta, project: Project): string {
    return meta.cwd ?? project.path
  }

  list(): SessionMeta[] {
    return [...this.sessions.values()].map((s) => s.meta).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** How many chats work with an account right now (the forecast of its limits weighs them). */
  activeChats(accountId: string): number {
    let count = 0
    for (const s of this.sessions.values()) {
      if (s.runAccount === accountId && s.runtime.status === 'running') count++
    }
    return count
  }

  /**
   * How many chats would lose something if Nexa quit now: a turn that runs or waits for the user,
   * prompts that wait, a compaction, shells or agents of the CLI in the background, `!` commands.
   */
  working(): number {
    let count = 0
    for (const s of this.sessions.values()) {
      if (this.atWork(s) || (!!s.run?.alive && this.busyInBackground(s)) || this.userShells.runsFor(s.meta.id)) count++
    }
    return count
  }

  /** Whether the chat is there and its CLI works for it (a scheduled run doesn't go into a turn that runs). */
  isWorking(id: string): boolean {
    const s = this.sessions.get(id)
    return !!s && this.atWork(s)
  }

  /** The chat's CLI works for it: a turn runs or waits, prompts wait, or it compacts. */
  private atWork(s: SessionState): boolean {
    return this.inWork(s) || !!s.sending
  }

  /** As `atWork`, without a prompt still on its way: what a stop of the CLI cuts off. */
  private inWork(s: SessionState): boolean {
    const { status, queued, compactingSince } = s.runtime
    return status === 'starting' || status === 'running' || status === 'waiting' || !!queued?.length || !!compactingSince
  }

  /** A shell or agent of the CLI still runs in the background, after its turn: it would end with the CLI. */
  private busyInBackground(s: SessionState): boolean {
    return !!s.items?.some(
      (i) => (i.kind === 'tool' && i.shell?.background === true && i.shell.status === 'running') || (i.kind === 'agent' && i.background === true && i.status === 'running'),
    )
  }

  /** What the chat's CLI does right now; null for a chat Nexa doesn't have. */
  statusOf(id: string): SessionStatus | null {
    return this.sessions.get(id)?.runtime.status ?? null
  }

  runtimeOf(id: string): SessionRuntime | null {
    return this.sessions.get(id)?.runtime ?? null
  }

  /** Agents of the chat's CLI at work in the background: the CLI goes on by itself once they are done. */
  backgroundAgents(id: string): number {
    return this.sessions.get(id)?.runtime.background?.agents ?? 0
  }

  /** What each chat that isn't idle does: for a window that comes later, and for other devices (Remote Control). */
  activeRuntimes(): Record<string, SessionRuntime> {
    const result: Record<string, SessionRuntime> = {}
    for (const s of this.sessions.values()) if (s.runtime.status !== 'idle') result[s.meta.id] = s.runtime
    return result
  }

  /** The chats whose CLI is up or at work; `nx` goes to one of them rather than starting another. */
  running(): Set<string> {
    const busy = (s: SessionState) => s.runtime.connected || ['starting', 'running', 'waiting'].includes(s.runtime.status)
    return new Set([...this.sessions.values()].filter(busy).map((s) => s.meta.id))
  }

  private get(id: string): SessionState {
    const s = this.sessions.get(id)
    if (!s) throw new Error('Den Chat gibt es nicht mehr.')
    return s
  }

  private async loaded(id: string): Promise<SessionState & { items: ChatItem[] }> {
    const s = this.get(id)
    if (!s.items) {
      s.loading ??= this.read(s).finally(() => (s.loading = null))
      const items = await s.loading
      if (!s.items) {
        s.items = items
        s.index = new Map(items.map((item, i) => [item.id, i]))
      }
    }
    return s as SessionState & { items: ChatItem[] }
  }

  /** The saved chat; for a session taken over from a CLI, its history read once into one. */
  private async read(s: SessionState): Promise<ChatItem[]> {
    const items = await this.store.load(s.meta.id)
    const source = s.meta.importedFrom
    if (items.length || !source) return items
    const meta = s.meta
    // Imported sessions have the one CLI they came from.
    const provider: ProviderId = meta.cli.claude ? 'claude' : meta.cli.codex ? 'codex' : meta.cli.antigravity ? 'antigravity' : 'claude'
    const notice = (text: string, detail: string): ChatItem => ({ kind: 'notice', id: randomUUID(), ts: Date.now(), provider, level: 'warning', text, detail })
    let imported: ChatItem[]
    try {
      imported =
        provider === 'codex'
          ? await this.codexHistory(meta)
          : provider === 'antigravity'
            ? await this.antigravityHistory(meta)
            : await readClaudeChat(source)
      // The CLI has seen all of it: the next prompt resumes its conversation without context.
      const link = meta.cli[provider]
      if (link) {
        link.seenItems = imported.length
        link.synced = Date.now()
      }
      if (!imported.length) imported = [notice('Den Verlauf dieses Chats gab die CLI nicht heraus', 'Er geht trotzdem dort weiter, wo er aufgehört hat.')]
    } catch (error) {
      console.warn('[sessions] history could not be read', error)
      imported = [
        provider !== 'claude'
          ? notice('Der Verlauf dieses Chats ließ sich nicht lesen', error instanceof Error ? error.message : String(error))
          : notice('Der Verlauf dieses Chats ist nicht mehr da', 'Claude Code hat sein Transkript gelöscht oder es liegt nicht mehr am alten Ort.'),
      ]
    }
    delete meta.importedFrom
    await this.store.rewrite(meta.id, imported)
    this.saveSoon()
    return imported
  }

  async create(input: SessionCreateInput): Promise<SessionMeta> {
    const project = this.projects.get(input.projectId)
    if (!project) throw new Error('Das Projekt gibt es nicht mehr.')
    const settings = this.settings()
    const chosen = input.account && this.accounts.has(input.account) ? this.accounts.get(input.account).provider : undefined
    const asked = input.provider ?? chosen
    if (asked) this.requireEnabled(asked)
    // The default may be off (settings edited by hand): then the first CLI that is on.
    const provider = asked ?? (settings[settings.defaults.provider].enabled ? settings.defaults.provider : (enabledProviders(settings)[0] ?? settings.defaults.provider))
    const args = Array.isArray(input.cliArgs) ? input.cliArgs.filter((arg): arg is string => typeof arg === 'string').slice(0, 100) : []
    // The folder last: a worktree is made only for a chat that comes about.
    const { project: target, cwd, worktree } =
      typeof input.worktree === 'string'
        ? await this.worktreePlace(project, input.cwd || project.path, input.worktree, input.worktreeBase === 'head' ? 'head' : 'fresh')
        : { project, cwd: input.cwd ? await this.subfolder(project, input.cwd) : undefined, worktree: undefined }
    const now = Date.now()
    const meta: SessionMeta = {
      id: randomUUID(),
      projectId: target.id,
      title: 'Neuer Chat',
      titleSource: 'auto',
      provider,
      model: input.model ?? settings[provider].model,
      effort: input.effort ?? settings[provider].effort,
      ...(provider === 'claude' && typeof input.ultracode === 'boolean' ? { ultracode: input.ultracode } : {}),
      permissionMode: supportedMode(provider, input.permissionMode ?? settings.defaults.permissionMode),
      createdAt: now,
      updatedAt: now,
      cli: {},
      accounts: { [provider]: this.accounts.resolve(provider, input.account, this.providers.defaultAccount(provider)) },
      ...(cwd ? { cwd } : {}),
      ...(args.length ? { cliArgs: { [provider]: args } } : {}),
      ...(worktree ? { worktree } : {}),
      ...(input.team === true ? { team: true } : {}),
      ...(input.scheduledTask ? { scheduledTask: { id: input.scheduledTask.id, name: input.scheduledTask.name } } : {}),
    }
    const s = this.state(meta)
    s.items = []
    this.sessions.set(meta.id, s)
    this.saveSoon()
    return meta
  }

  /**
   * Where a new chat in a worktree works (`SessionCreateInput.worktree`): in the worktree, made or entered
   * again, of the repository `folder` lies in. Git makes it, not `claude --worktree`, so Codex can work in
   * it as well (see docs/PROTOCOLS.md). The chat goes to `project` when the worktree lies in it, else to
   * the innermost project it lies in, else to a new one for the repository's main checkout. One entered
   * again is brought up to date with `fresh` only while no other chat works in it.
   */
  private async worktreePlace(
    project: Project,
    folder: string,
    name: string,
    base: WorktreeBaseChoice,
  ): Promise<{ project: Project; cwd: string | undefined; worktree: NonNullable<SessionMeta['worktree']> }> {
    if (!this.git) throw new Error('Worktrees gibt es hier nicht.')
    const added = await this.git.addWorktree(resolve(folder), name, { base, inUse: (path) => this.inUse(path) })
    const { path, branch, root } = added
    const target = inFolder(path, project.path) ? project : (this.projects.containing(path) ?? (await this.projects.create({ path: root })))
    return { project: target, cwd: folderKey(path) === folderKey(target.path) ? undefined : path, worktree: { path, branch, ...(added.base ? { base: added.base } : {}) } }
  }

  /**
   * A new chat that goes on from where this one is now, while this one stays as it is (Claude Code's
   * `/branch`): its items and settings, and each CLI's conversation, which the new chat's next prompt
   * forks at the chat's last answer (`CliLink.fork`).
   */
  async fork(id: string): Promise<SessionMeta> {
    const s = await this.loaded(id)
    this.requireAtRest(s, 'abzweigen')
    // What was said in a terminal meanwhile belongs to what the new chat goes on from.
    await this.syncCli(id).catch((error) => console.warn('[sessions] transcript could not be compared', error))
    const from = s.meta
    const project = this.projects.get(from.projectId)
    if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
    const cli: SessionMeta['cli'] = {}
    for (const provider of Object.keys(from.cli) as ProviderId[]) {
      const link = from.cli[provider]!
      // A chat branched off and not yet used: the same point of the same conversation.
      const at = link.fork ? link.fork.at : await this.forkPointOf(s, provider, link, this.cwdOf(from, project)).catch(() => null)
      cli[provider] = { ...link, fork: at ? { at } : {} }
    }
    const now = Date.now()
    // The conversations from before a `/clear` stay the old chat's: deleting the new one leaves them.
    // A branch is the user's own chat, no run of the task.
    const { pinned: _pinned, archived: _archived, importedFrom: _imported, earlierCli: _earlier, scheduledTask: _task, helper: _helper, ...rest } = from
    const meta: SessionMeta = {
      ...structuredClone(rest),
      id: randomUUID(),
      title: `${from.title} (Abzweig)`,
      createdAt: now,
      updatedAt: now,
      cli,
    }
    const items: ChatItem[] = [
      ...structuredClone(s.items),
      { kind: 'notice', id: randomUUID(), ts: now, provider: meta.provider, level: 'info', text: `Abgezweigt von „${from.title}“` },
    ]
    await this.store.rewrite(meta.id, items)
    // Its prompts are the old chat's too: what they changed, and rewinding to them.
    await this.checkpoints?.copy(from.id, meta.id).catch((error) => console.warn('[checkpoints] not copied', error))
    const fork = this.state(meta)
    fork.items = items
    fork.index = new Map(items.map((item, i) => [item.id, i]))
    this.sessions.set(meta.id, fork)
    this.saveSoon()
    return meta
  }

  /**
   * Sends a prompt of the chat anew, changed: the chat goes on from before it, and what came after it
   * (answers, tools, later prompts) is gone. Each CLI branches its conversation off at its last answer
   * before the prompt, as `fork` does, into a new one at its next start; the old one stays the chat's
   * (`earlierCli`) and goes along when the chat is deleted. Files the agent changed stay as they are.
   * While the agent works, the turn ends here: what it does belongs to what came after the prompt.
   */
  async edit(id: string, itemId: string, input: SendInput): Promise<void> {
    const s = await this.loaded(id)
    const meta = s.meta
    const project = this.projects.get(meta.projectId)
    if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
    const at = s.index.get(itemId)
    if (at === undefined || s.items[at]?.kind !== 'user') throw new Error('Diesen Prompt gibt es im Chat nicht mehr.')
    // Shells and agents started after the prompt go with the rest of it; one from before it would stay
    // in the chat, said to run, while its process ends with the CLI's.
    if (this.inBackground(s, s.items.slice(0, at))) {
      throw new Error('Im Hintergrund läuft noch eine Shell oder ein Agent von vor diesem Prompt. Sobald sie fertig sind, lässt er sich bearbeiten.')
    }
    // Above a `/clear` no CLI knows the chat any more.
    if (at < (meta.contextFrom ?? 0)) throw new Error('Prompts über „Kontext geleert“ lassen sich nicht mehr bearbeiten.')
    if (!input.text.trim() && !input.images?.length) return
    // What would stop the prompt, before the chat loses anything: its CLI is stopped below, so the
    // pause of another chat would refuse it then.
    this.requireEnabled(meta.provider)
    if (!this.providers.isReady(meta.provider)) throw new Error(`${PROVIDERS[meta.provider].name} ist nicht installiert.`)
    this.requireSignedIn(meta, meta.provider)
    this.requireNotPaused(id)

    // Its process holds the conversation as it was, and a turn it still works on; prompts queued for
    // that turn land after the edited one and go with it.
    if (s.run) await this.stop(id)
    const before = s.items.slice(0, at)
    const cwd = this.cwdOf(meta, project)
    for (const provider of PROVIDER_IDS) {
      const link = meta.cli[provider]
      if (!link) continue
      const point = await this.editPoint(s, provider, link, before, cwd).catch(() => null)
      // One not forked yet is still the other chat's.
      if (!link.fork) meta.earlierCli = [...(meta.earlierCli ?? []), { [provider]: structuredClone(link) }]
      const { synced: _synced, ...kept } = link
      // Without an answer of the CLI before the prompt, it starts anew, with the chat as context.
      if (point) meta.cli[provider] = { ...kept, fork: { at: point.at }, seenItems: Math.min(link.seenItems, point.seen) }
      else delete meta.cli[provider]
    }
    for (const item of s.items.splice(at)) s.index.delete(item.id)
    s.outside = undefined
    delete meta.context
    await this.checkpoints?.keep(id, new Set(s.items.filter((i) => i.kind === 'user').map((i) => i.id))).catch(() => undefined)
    await this.store.rewrite(id, s.items)
    this.emit('event', { type: 'truncated', sessionId: id, length: at })
    this.setRuntime(s, { ...IDLE })
    await this.send(id, input)
  }

  /**
   * Where a CLI's conversation goes on from when the chat goes on from `before`: Codex's last turn in
   * it, Claude Code's last answer in it; `seen`, how many of the chat's items the CLI knows then.
   */
  private async editPoint(s: SessionState, provider: ProviderId, link: CliLink, before: ChatItem[], cwd: string): Promise<{ at: string; seen: number } | null> {
    if (provider === 'antigravity') {
      // Its copy ends before the prompt's time (`forkAntigravity`): what it made from then on is after the prompt.
      const end = before.findLastIndex((i) => i.kind === 'turn' && i.provider === 'antigravity')
      const prompt = s.items?.[before.length]
      return end < 0 || !prompt ? null : { at: String(prompt.ts), seen: end + 1 }
    }
    if (provider === 'codex') {
      const end = before.findLastIndex((i) => i.kind === 'turn' && i.provider === 'codex' && i.id.startsWith('turn:'))
      return end < 0 ? null : { at: before[end]!.id.slice('turn:'.length), seen: end + 1 }
    }
    // Its answers are `<message id>:<block>`, the message's id is in the transcript.
    const answer = before.findLastIndex((i) => i.kind === 'assistant' && i.provider === 'claude' && !i.parentId && i.id.includes(':'))
    if (answer < 0) return null
    const id = before[answer]!.id
    const paths = link.configDir ? claudePaths(link.configDir, true) : this.accounts.claudePaths(this.accountFor(s.meta, 'claude'))
    const transcript = await findClaudeTranscript(paths.projectsDir, link.sessionId, cwd)
    const at = transcript ? forkPoint(await readFile(transcript, 'utf8'), id.slice(0, id.lastIndexOf(':'))) : null
    if (!at) return null
    const end = before.findIndex((i, n) => n > answer && i.kind === 'turn')
    return { at, seen: end < 0 ? before.length : end + 1 }
  }

  /**
   * Where a fork of the chat's conversation with a CLI ends: Claude Code's last answer, Codex's last
   * turn, Antigravity's now (its copy leaves out prompts made after it).
   */
  private async forkPointOf(s: SessionState & { items: ChatItem[] }, provider: ProviderId, link: CliLink, cwd: string): Promise<string | null> {
    if (provider === 'antigravity') return String(Date.now())
    if (provider === 'codex') {
      const turn = s.items.findLast((i) => i.kind === 'turn' && i.provider === 'codex' && i.id.startsWith('turn:'))
      return turn ? turn.id.slice('turn:'.length) : null
    }
    const paths = link.configDir ? claudePaths(link.configDir, true) : this.accounts.claudePaths(this.accountFor(s.meta, 'claude'))
    const transcript = await findClaudeTranscript(paths.projectsDir, link.sessionId, cwd)
    return transcript ? forkPoint(await readFile(transcript, 'utf8')) : null
  }

  /** A folder in the project for a chat to work in; undefined for the project's own. */
  private async subfolder(project: Project, path: string): Promise<string | undefined> {
    const folder = resolve(path)
    if (!inFolder(folder, project.path)) throw new Error(`„${folder}“ liegt nicht im Projekt „${project.name}“.`)
    const isDirectory = await stat(folder).then(
      (st) => st.isDirectory(),
      () => false,
    )
    if (!isDirectory) throw new Error(`Den Ordner „${folder}“ gibt es nicht.`)
    return folderKey(folder) === folderKey(project.path) ? undefined : folder
  }

  /**
   * Sessions taken over from elsewhere (the Claude Manager), with the CLI's conversation each continues;
   * their chats are read from it when they are opened first. Those whose conversation Nexa knows already are left out.
   */
  adopt(metas: readonly Omit<SessionMeta, 'id'>[]): number {
    const known = this.knownCliSessions()
    let added = 0
    for (const partial of metas) {
      const ids = Object.values(partial.cli).map((link) => link.sessionId)
      if (ids.some((id) => known.has(id)) || !this.projects.get(partial.projectId)) continue
      ids.forEach((id) => known.add(id))
      const meta: SessionMeta = { ...partial, id: randomUUID() }
      this.sessions.set(meta.id, this.state(meta))
      added++
    }
    if (added) this.saveSoon()
    return added
  }

  /**
   * Moves chats to other projects, each keeping the folder it works in (`cwd`, absolute): the CLI goes
   * on where it was, only the sidebar shows it elsewhere.
   */
  relocate(moves: readonly { id: string; projectId: string; cwd: string }[]): void {
    let moved = 0
    for (const move of moves) {
      const s = this.sessions.get(move.id)
      const project = this.projects.get(move.projectId)
      if (!s || !project) continue
      s.meta.projectId = project.id
      if (folderKey(move.cwd) === folderKey(project.path)) delete s.meta.cwd
      else s.meta.cwd = move.cwd
      moved++
    }
    if (moved) this.saveSoon()
  }

  /**
   * Moves a chat to another project or folder: from its next prompt on, its agent works there with
   * its conversation, as after `/cd` in Claude Code. Claude Code resumes a session only from the
   * project folder of its working directory, so its transcript moves along; Codex gets the folder
   * with every `thread/resume`. A chat whose CLI is at work stays where it is.
   */
  async move(id: string, target: SessionMoveInput, options: { whileWorking?: boolean } = {}): Promise<SessionMeta> {
    const s = await this.loaded(id)
    const meta = s.meta
    // Before anything else: "another folder" may make a project. `whileWorking`: only into another
    // project with the same folder, which the CLI doesn't notice.
    if (!options.whileWorking) this.requireAtRest(s)
    const { project, cwd } = await this.moveTarget(target)
    const from = this.projects.get(meta.projectId)
    const before = from ? this.cwdOf(meta, from) : null
    const after = cwd ?? project.path
    const sameFolder = before !== null && folderKey(before) === folderKey(after)
    // The same folder spelled otherwise (Windows): the chat takes the spelling it is given, which the
    // CLIs see; its transcript stays, the folder of Claude Code is the same one.
    if (meta.projectId === project.id && sameFolder && (meta.cwd ?? undefined) === cwd) return meta
    if (!sameFolder) {
      if (options.whileWorking) this.requireAtRest(s)
      if (s.run) await this.stop(id)
      await this.moveClaudeSession(meta, before ?? after, after)
    }
    meta.projectId = project.id
    if (cwd) meta.cwd = cwd
    else delete meta.cwd
    // Out of its worktree, deleting the chat doesn't take the worktree along any more.
    if (meta.worktree && !inFolder(after, meta.worktree.path)) delete meta.worktree
    if (!sameFolder) {
      this.put(s, { kind: 'notice', id: randomUUID(), ts: Date.now(), provider: meta.provider, level: 'info', text: `Verschoben nach „${project.name}“`, detail: after })
    }
    this.saveSoon()
    return meta
  }

  /** The project and the folder in it (undefined: its own) a chat moves to; a folder outside every project gets one. */
  private async moveTarget(target: SessionMoveInput): Promise<{ project: Project; cwd: string | undefined }> {
    if ('folder' in target) {
      const folder = resolve(target.folder)
      const project = this.projects.containing(folder) ?? (await this.projects.create({ path: folder }))
      return { project, cwd: await this.subfolder(project, folder) }
    }
    const project = this.projects.get(target.projectId)
    if (!project) throw new Error('Das Projekt gibt es nicht mehr.')
    return { project, cwd: target.cwd ? await this.subfolder(project, target.cwd) : undefined }
  }

  /** Whether the chat's CLI is at rest: no turn, question, shell or agent of it that still runs. */
  private requireAtRest(s: SessionState, action: 'verschieben' | 'abzweigen' | 'leeren' | 'zurückspulen' = 'verschieben'): void {
    const status = s.runtime.status
    if (status === 'running' || status === 'starting' || status === 'waiting') {
      throw new Error(`Der Chat arbeitet gerade. Sobald er fertig ist, lässt er sich ${action}.`)
    }
    if (this.inBackground(s, s.items ?? [])) throw new Error(`Im Hintergrund läuft noch eine Shell oder ein Agent des Chats. Sobald sie fertig sind, lässt er sich ${action}.`)
  }

  /** Whether a shell in the background or an agent of `items` still runs. */
  private inBackground(s: SessionState, items: readonly ChatItem[]): boolean {
    // Only a CLI that still runs has them; after a restart a state left on "running" means nothing.
    if (!s.run?.alive) return false
    return items.some((i) => (i.kind === 'tool' && i.shell?.background && i.shell.status === 'running') || (i.kind === 'agent' && i.status === 'running'))
  }

  /** Claude Code's transcript of the chat into the project folder of `to`; without one there is nothing to move. */
  private async moveClaudeSession(meta: SessionMeta, from: string, to: string): Promise<void> {
    const link = meta.cli.claude
    if (!link) return
    if (link.fork) {
      // The transcript is still the other chat's, which stays where it is: Claude Code gets the chat as
      // context in the new folder instead.
      delete meta.cli.claude
      return
    }
    const paths = this.claudePathsOf(meta)
    const transcript = await findClaudeTranscript(paths.projectsDir, link.sessionId, from)
    if (transcript && !(await relocateClaudeSession(paths.projectsDir, transcript, link.sessionId, to))) {
      console.warn('[sessions] a copy of the conversation lies in the new folder already, Claude Code resumes that one', meta.id)
    }
  }

  /**
   * After the folder `from` moved to `to`: the chats working in it, or with a folder added or a worktree
   * in it, have them as they are now; a chat taken over from Claude Code and never opened reads its
   * transcript where `movedFile` says it went. Their CLIs must be at rest (`requireAtRest`). Returns
   * the chats changed and how to put them back.
   */
  remapFolders(from: string, to: string, movedFile: (path: string) => string | null = () => null): { ids: string[]; undo: () => void } {
    const before = new Map<string, Pick<SessionMeta, 'cwd' | 'dirs' | 'worktree' | 'importedFrom'>>()
    const moved = (path: string) => movedPath(path, from, to)
    for (const s of this.sessions.values()) {
      const meta = s.meta
      const cwd = meta.cwd ? moved(meta.cwd) : null
      const dirs = meta.dirs?.map((dir) => moved(dir) ?? dir)
      const worktree = meta.worktree ? moved(meta.worktree.path) : null
      const imported = meta.importedFrom ? movedFile(meta.importedFrom) : null
      if (!cwd && !worktree && !imported && !dirs?.some((dir, i) => dir !== meta.dirs![i])) continue
      before.set(meta.id, structuredClone({ cwd: meta.cwd, dirs: meta.dirs, worktree: meta.worktree, importedFrom: meta.importedFrom }))
      if (cwd) meta.cwd = cwd
      if (dirs) meta.dirs = dirs
      if (worktree) meta.worktree = { ...meta.worktree!, path: worktree }
      if (imported) meta.importedFrom = imported
      // Codex' rollout as last found lies outside the folder; its path stays, the look-up starts anew.
      s.rollout = undefined
    }
    if (before.size) this.saveSoon()
    return {
      ids: [...before.keys()],
      undo: () => {
        for (const [id, old] of before) {
          const meta = this.sessions.get(id)?.meta
          if (!meta) continue
          for (const key of ['cwd', 'dirs', 'worktree', 'importedFrom'] as const) {
            if (old[key] === undefined) delete meta[key]
            else (meta as unknown as Record<string, unknown>)[key] = old[key]
          }
        }
        if (before.size) this.saveSoon()
      },
    }
  }

  /**
   * Ends the CLIs and `!` commands of the chats in `folder`, which is about to move: their processes
   * hold it as their working directory. Chats at work there are left alone; their ids come back.
   */
  async releaseFolder(folder: string, except: string | null = null): Promise<string[]> {
    const working: string[] = []
    for (const id of this.chatsIn(folder)) {
      if (id === except) continue
      if (this.isBusy(id)) {
        working.push(id)
        continue
      }
      if (this.sessions.get(id)?.run) await this.stop(id).catch(() => undefined)
      this.userShells.stopAll(id)
    }
    return working
  }

  /** Whether a chat works in the folder or in one in it (also as a folder added to it), by id. */
  chatsIn(folder: string): string[] {
    const ids: string[] = []
    for (const s of this.sessions.values()) {
      const own = s.meta.cwd ?? this.projects.get(s.meta.projectId)?.path
      if ([own, ...(s.meta.dirs ?? []), s.meta.worktree?.path].some((dir) => dir && inFolder(dir, folder))) ids.push(s.meta.id)
    }
    return ids
  }

  /** The process of each chat's CLI that runs: what it started (MCP servers, shells) runs below it. */
  runPids(): { sessionId: string; pid: number }[] {
    return [...this.sessions.values()].flatMap((s) => (s.run?.alive && s.run.pid ? [{ sessionId: s.meta.id, pid: s.run.pid }] : []))
  }

  /** The Claude Code folders of the chat's account. */
  private claudePathsOf(meta: SessionMeta) {
    const link = meta.cli.claude
    return link?.configDir ? claudePaths(link.configDir, true) : this.accounts.claudePaths(this.accountFor(meta, 'claude'))
  }

  /**
   * For the chats in `folder` (all without one): whether their folder is there, and whether Claude
   * Code's transcript lies where Claude Code looks for it (the project folder of the working directory),
   * else where it lies. After folders moved, a chat whose transcript stayed behind starts anew.
   * `repair`: such a transcript moves to where it belongs (as `move` does), unless the chat is at work.
   */
  async checkChats(folder?: string, repair = false): Promise<ChatCheck[]> {
    const wanted = folder ? new Set(this.chatsIn(folder)) : null
    const checks: ChatCheck[] = []
    for (const s of this.sessions.values()) {
      const meta = s.meta
      const project = this.projects.get(meta.projectId)
      if (!project || (wanted && !wanted.has(meta.id))) continue
      const cwd = this.cwdOf(meta, project)
      const check: ChatCheck = {
        id: meta.id,
        title: meta.title,
        archived: !!meta.archived,
        folder: cwd,
        folderExists: await stat(cwd).then(
          (st) => st.isDirectory(),
          () => false,
        ),
      }
      const link = meta.cli.claude
      // A fork reads the other chat's transcript; one in WSL lies in the distribution.
      if (link && !link.fork && !wslLocation(cwd)) {
        const { projectsDir } = this.claudePathsOf(meta)
        const expected = join(projectsDir, claudeProjectKey(cwd), `${link.sessionId}.jsonl`)
        const there = await stat(expected).then(
          (st) => st.isFile(),
          () => false,
        )
        check.transcript = there ? { expected } : { expected, found: await findClaudeTranscript(projectsDir, link.sessionId, cwd) }
        const found = check.transcript.found
        if (repair && found && !this.isBusy(meta.id)) {
          try {
            // Its CLI has the transcript open where it was.
            if (s.run) await this.stop(meta.id)
            await relocateClaudeSession(projectsDir, found, link.sessionId, cwd)
            check.transcript.repaired = true
          } catch (error) {
            check.transcript.error = error instanceof Error ? error.message : String(error)
          }
        }
      }
      checks.push(check)
    }
    return checks
  }

  /**
   * Claude Code's memory of the folder `from` into that of the folder the chat works in now (after it
   * moved): copied, or moved; never over a memory file there (claude-merge.ts). `auto`: moved when no
   * other session works in `from` (no chat of Nexa, no transcript of Claude Code left there), else it
   * stays. Null when there was none.
   */
  async takeMemory(id: string, from: string, mode: 'copy' | 'move' | 'auto'): Promise<MemoryTaken | null> {
    const meta = (await this.loaded(id)).meta
    const project = this.projects.get(meta.projectId)
    if (!project || (meta.provider !== 'claude' && !meta.cli.claude)) return null
    const { projectsDir } = this.claudePathsOf(meta)
    const source = join(projectsDir, claudeProjectKey(from), 'memory')
    const target = join(projectsDir, claudeProjectKey(this.cwdOf(meta, project)), 'memory')
    const isDirectory = await stat(source).then(
      (st) => st.isDirectory(),
      () => false,
    )
    if (folderKey(source) === folderKey(target) || !isDirectory) return null
    if (mode === 'auto') {
      const chats = [...this.sessions.values()].filter((other) => {
        const at = this.projects.get(other.meta.projectId)
        return other.meta.id !== id && !!at && folderKey(this.cwdOf(other.meta, at)) === folderKey(from)
      }).length
      const transcripts = (await readdir(dirname(source)).catch(() => [] as string[])).filter((name) => name.endsWith('.jsonl')).length
      if (chats || transcripts) return { mode: 'stayed', chats, transcripts }
    }
    const moving = mode !== 'copy'
    const log = emptyMergeLog()
    await mergeFolder(source, target, log, { copy: !moving, label: memoryLabel(from) })
    // A folder of Claude Code with nothing left in it goes.
    if (moving) await rmdir(dirname(source)).catch(() => undefined)
    return { mode: moving ? 'move' : 'copy', files: log.moved.length + log.copied.length + log.appended.length, conflicts: log.conflicts, renamed: log.renamed }
  }

  /**
   * Whether the chat's CLI is busy: a turn runs or waits, prompts wait, it compacts, or shells or agents
   * of it, or `!` commands, run in the background. A busy chat isn't moved or paused without asking.
   */
  isBusy(id: string): boolean {
    const s = this.sessions.get(id)
    return !!s && (this.atWork(s) || (!!s.run?.alive && this.busyInBackground(s)) || this.userShells.runsFor(id))
  }

  /** Whether the chat's CLI runs (also idle, waiting for the next prompt). */
  hasRun(id: string): boolean {
    return !!this.sessions.get(id)?.run
  }

  // Pausing the other chats, and work after a turn (Nexa's manage tools) ---------------------------

  /**
   * Holds the other chats while one chat's agent rearranges folders (`chats_pause`): their CLIs end, so
   * that neither they nor their `!` commands keep files open, and none starts again until the holder
   * resumes them, its turn ends, or `PAUSE_MS` pass. A chat at work stays at work unless `interrupt`;
   * one cut off goes on with the prompt for after a limit once the pause ends.
   */
  async pauseOthers(by: string, interrupt: boolean, title?: string): Promise<{ stopped: string[]; working: string[]; interrupted: string[] }> {
    // `title`: a holder on another device, which isn't a chat here.
    const holder = { meta: { title: title ?? this.get(by).meta.title } }
    const result = { stopped: [] as string[], working: [] as string[], interrupted: [] as string[] }
    const interrupted = this.paused?.by === by ? this.paused.interrupted : new Set<string>()
    this.paused = { by, title: holder.meta.title, until: Date.now() + PAUSE_MS, interrupted }
    for (const s of [...this.sessions.values()]) {
      const id = s.meta.id
      if (id === by) continue
      const busy = this.isBusy(id)
      if (busy && !interrupt) {
        result.working.push(id)
        continue
      }
      if (!busy && !s.run) continue
      await this.stop(id).catch(() => undefined)
      this.userShells.stopAll(id)
      if (busy) {
        interrupted.add(id)
        result.interrupted.push(id)
        this.notice(id, `Angehalten von „${holder.meta.title}“`, 'Geht weiter, sobald der Chat dort fertig ist.')
      } else {
        result.stopped.push(id)
      }
    }
    return result
  }

  /**
   * Ends the pause of `pauseOthers` (`by`: only that holder's; null: whoever's); the chats cut off go on.
   * Null when there was none.
   */
  async resumeOthers(by: string | null): Promise<{ by: string; continued: string[] } | null> {
    const pause = this.paused
    if (!pause || (by !== null && pause.by !== by)) return null
    this.paused = null
    const text = this.settings().chat.continuePrompt.trim() || DEFAULT_CONTINUE_PROMPT
    const continued: string[] = []
    for (const id of pause.interrupted) {
      if (!this.sessions.has(id)) continue
      try {
        await this.send(id, { text })
        continued.push(id)
      } catch (error) {
        this.notice(id, 'Ging nach dem Anhalten nicht weiter', error instanceof Error ? error.message : String(error), 'warning')
      }
    }
    return { by: pause.by, continued }
  }

  /** The pause that holds the chats, if one does and hasn't run out; one that ran out ends now. */
  pausedBy(): { by: string; title: string; until: number } | null {
    if (!this.paused) return null
    if (Date.now() > this.paused.until) {
      void this.resumeOthers(null)
      return null
    }
    const { by, title, until } = this.paused
    return { by, title, until }
  }

  /** A chat held by a pause doesn't start its CLI: it might take up files that are being moved. */
  private requireNotPaused(id: string): void {
    const pause = this.pausedBy()
    if (pause && pause.by !== id) {
      throw new Error(`Nexa hält die Chats gerade an, solange „${pause.title}“ Ordner umräumt. Das endet, sobald der Chat dort fertig ist.`)
    }
  }

  /**
   * Work for after the chat's turn, once its CLI ended (moving the folder it works in: its own process
   * holds it). Runs when the turn is over and no prompt waits; a turn the user stopped drops it, with a
   * note, or runs `whenStopped` instead.
   */
  afterTurn(id: string, label: string, task: () => Promise<void>, whenStopped?: () => Promise<void>): void {
    this.get(id)
    const tasks = this.afterTurnTasks.get(id) ?? []
    tasks.push({ label, task, whenStopped })
    this.afterTurnTasks.set(id, tasks)
  }

  /** The turn of chat `id` is over: its work for after the turn, then the end of a pause it holds. */
  private async turnOver(id: string, stopped: boolean): Promise<void> {
    // Its own `stop` below, or a cut-off reported meanwhile, must not end the pause before the work is done.
    if (this.turningOver.has(id)) return
    this.turningOver.add(id)
    try {
      await this.doTurnOver(id, stopped)
    } finally {
      this.turningOver.delete(id)
    }
  }

  private async doTurnOver(id: string, stopped: boolean): Promise<void> {
    const tasks = this.afterTurnTasks.get(id) ?? []
    this.afterTurnTasks.delete(id)
    const dropped = stopped ? tasks.filter((t) => !t.whenStopped) : []
    if (dropped.length) {
      this.notice(id, dropped.length === 1 ? `Nicht ausgeführt: ${dropped[0]!.label}` : `${dropped.length} Aufgaben nicht ausgeführt`, 'Der Turn wurde angehalten.', 'warning')
    }
    const due = tasks.filter((t) => !dropped.includes(t))
    if (due.length) {
      // Its own process lets go of the folder.
      await this.stop(id).catch(() => undefined)
      for (const { label, task, whenStopped } of due) {
        await (stopped && whenStopped ? whenStopped : task)().catch((error: unknown) =>
          this.notice(id, `Fehlgeschlagen: ${label}`, error instanceof Error ? error.message : String(error), 'warning'),
        )
      }
    }
    if (this.paused?.by === id) await this.resumeOthers(id)
  }

  /** The CLI conversations Nexa's sessions continue, to tell which are taken over already. */
  knownCliSessions(): Set<string> {
    return new Set([...this.sessions.values()].flatMap((s) => Object.values(s.meta.cli).map((link) => link.sessionId)))
  }

  /** The items of a session with the folder it works in, for what can be derived from its history. */
  async history(id: string): Promise<{ items: readonly ChatItem[]; cwd: string } | null> {
    if (!this.sessions.has(id)) return null
    const s = await this.loaded(id)
    const project = this.projects.get(s.meta.projectId)
    return project ? { items: s.items, cwd: this.cwdOf(s.meta, project) } : null
  }

  /** The chat as a Markdown document, with the name its file gets (see `chatMarkdown`). */
  async markdown(id: string, branchOf: (cwd: string) => Promise<string | null>): Promise<{ markdown: string; fileName: string }> {
    const s = this.get(id)
    const meta = s.meta
    // One not opened isn't loaded into the session for this: it may stay out of memory.
    const items = s.items ?? (await this.savedItems(s))
    const project = this.projects.get(meta.projectId)
    const cwd = project ? this.cwdOf(meta, project) : undefined
    const cli = Object.fromEntries(Object.entries(meta.cli).map(([provider, link]) => [provider, link.sessionId]))
    const info = {
      title: meta.title,
      cwd,
      branch: cwd ? await branchOf(cwd).catch(() => null) : null,
      model: meta.model || undefined,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      cli,
    }
    return { markdown: chatMarkdown(info, items), fileName: markdownFileName(meta.title) }
  }

  /** What the agent said last in the chat's main thread; null when it hasn't said anything yet. */
  async lastAnswer(id: string): Promise<string | null> {
    const s = this.get(id)
    return lastAnswer(s.items ?? (await this.savedItems(s)))
  }

  /**
   * Has the chat's CLI compact its conversation now (Codex `thread/compact/start`; Claude Code takes
   * `/compact` as a prompt). Not while it works, and not before it has a conversation.
   */
  async compact(id: string): Promise<void> {
    const s = await this.loaded(id)
    const meta = s.meta
    const project = this.projects.get(meta.projectId)
    if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
    const provider = meta.provider
    if (!meta.cli[provider]) throw new Error(`${PROVIDERS[provider].name} hat in diesem Chat noch nichts, was sich zusammenfassen ließe.`)
    const status = s.runtime.status
    if (s.run?.alive && (status === 'running' || status === 'waiting' || status === 'starting')) {
      throw new Error('Der Agent arbeitet gerade. Fasse den Kontext zusammen, wenn er fertig ist.')
    }
    this.requireEnabled(provider)
    const accountId = await this.useAccount(s, provider, this.cwdOf(meta, project))
    const run = await this.ensureRun(s, accountId)
    if (!run.compact) {
      await run.send({ id: randomUUID(), text: '/compact' })
      return
    }
    await run.compact()
  }

  /**
   * `/btw`: a question beside the conversation, answered by the chat's CLI from what it holds, also
   * while a turn runs, which goes on (Claude Code's `side_question`). It goes into neither the chat's
   * history nor the conversation; without a running CLI one starts for it, as for a prompt.
   */
  async sideQuestion(id: string, question: string): Promise<SideAnswer> {
    const text = question.trim()
    if (!text) throw new Error('Die Frage fehlt.')
    const s = await this.loaded(id)
    const meta = s.meta
    const provider = meta.provider
    const name = PROVIDERS[provider].name
    if (!PROVIDERS[provider].sideQuestions) throw new Error(`Nebenfragen gehen bisher nur mit Claude Code, nicht mit ${name}.`)
    if (!meta.cli[provider]) throw new Error(`${name} hat in diesem Chat noch keine Unterhaltung, zu der sich etwas fragen ließe.`)
    let run = s.run?.alive && s.runProvider === provider ? s.run : null
    if (!run) {
      const project = this.projects.get(meta.projectId)
      if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
      this.requireEnabled(provider)
      const accountId = await this.useAccount(s, provider, this.cwdOf(meta, project))
      run = await this.ensureRun(s, accountId)
    }
    if (!run.sideQuestion) throw new Error(`Nebenfragen gehen bisher nur mit Claude Code, nicht mit ${name}.`)
    return run.sideQuestion(text)
  }

  /**
   * Empties the context and keeps the chat with its name, pin and place (Claude Code's `/clear`, which
   * starts a new conversation, here in the same chat): the next prompt starts a new conversation with
   * the CLI, and what was said so far stays readable above a notice but goes to no CLI any more. The
   * old conversations stay the chat's (`earlierCli`), to go along when it is deleted.
   */
  async clear(id: string): Promise<SessionMeta> {
    const s = await this.loaded(id)
    this.requireAtRest(s, 'leeren')
    const meta = s.meta
    // Cleared just now and nothing said since: a second notice would say nothing new.
    const said = s.items.slice(meta.contextFrom ?? 0).some((i) => i.kind === 'user' || i.kind === 'assistant')
    if (!said && !Object.keys(meta.cli).length) return meta
    // Its process holds the old conversation.
    await this.stop(id)
    delete s.teamTold
    if (Object.keys(meta.cli).length) meta.earlierCli = [...(meta.earlierCli ?? []), meta.cli]
    meta.cli = {}
    delete meta.context
    this.put(s, {
      kind: 'notice',
      id: randomUUID(),
      ts: Date.now(),
      provider: meta.provider,
      level: 'info',
      text: 'Kontext geleert',
      detail: 'Was darüber steht, kennt der Agent nicht mehr.',
      cleared: true,
    })
    meta.contextFrom = s.items.length
    meta.updatedAt = Date.now()
    // A new conversation has no context yet, and isn't open anywhere else.
    this.setRuntime(s, { ...IDLE })
    this.saveSoon()
    return meta
  }

  async open(id: string): Promise<SessionDetail> {
    const s = await this.loaded(id)
    // With what was written to it outside Nexa since the chat was last open.
    await this.syncCli(id).catch((error) => console.warn('[sessions] transcript could not be compared', error))
    return { meta: s.meta, items: s.items, runtime: s.runtime }
  }

  /**
   * Takes into the chat what its CLIs' conversations gained outside Nexa (`claude --resume` or the
   * Codex TUI in a terminal, Claude Desktop, VS Code) since the chat last held them, finished turns
   * only, and notes where else one is open now. Nexa's own CLI of the chat, idle, holds the
   * conversation as it was: it ends, and the next prompt resumes with what came. The number of items added.
   */
  /** The chats that need the user, for the inbox of the app and the phone (shared/inbox.ts). */
  inbox(): InboxEntry[] {
    return inboxEntries(
      this.list(),
      (id) => this.sessions.get(id)?.runtime,
      (id) => this.sessions.get(id)?.items ?? null,
    )
  }

  /** A window of this or another device shows the chat: its last turn counts as read everywhere. */
  seen(id: string): void {
    const s = this.sessions.get(id)
    if (!s || !isUnread(s.meta)) return
    s.meta.seenAt = Date.now()
    this.saveSoon()
  }

  syncCli(id: string): Promise<number> {
    const s = this.get(id)
    s.syncing ??= this.readOutside(s).finally(() => (s.syncing = undefined))
    return s.syncing
  }

  private async readOutside(s: SessionState): Promise<number> {
    await this.loaded(s.meta.id)
    const meta = s.meta
    const project = this.projects.get(meta.projectId)
    // A conversation not forked yet is the other chat's: what comes to it there isn't this chat's.
    const linked = PROVIDER_IDS.filter((p) => meta.cli[p] && !meta.cli[p]!.fork)
    if (!linked.length || !project || !s.items) return 0
    let elsewhere: SessionRuntime['openElsewhere']
    for (const provider of linked) {
      const where = elsewhere ? null : await this.openElsewhere(s, provider).catch(() => null)
      if (where) elsewhere = { provider, where }
    }
    const before = s.runtime.openElsewhere
    if (elsewhere?.where !== before?.where || elsewhere?.provider !== before?.provider) {
      const { openElsewhere: _, ...rest } = s.runtime
      this.setRuntime(s, elsewhere ? { ...rest, openElsewhere: elsewhere } : rest)
    }
    let added = 0
    for (const provider of linked) {
      // Not into a turn at work, of either CLI: its items would come between the turn's.
      if (this.busy(s)) break
      const found =
        provider === 'claude' ? await this.claudeOutside(s, project) : provider === 'codex' ? await this.codexOutside(s) : await this.antigravityOutside(s)
      if (found && !this.busy(s)) added += await this.takeOutside(s, provider, found)
    }
    return added
  }

  private busy(s: SessionState): boolean {
    const status = s.runtime.status
    // Also after its turn while an agent or shell of it runs in the background: what that writes to the
    // conversation is Nexa's own, and taking it as from outside ended the run, and the agent with it.
    return !!s.run?.alive && (status === 'running' || status === 'waiting' || status === 'starting' || this.busyInBackground(s))
  }

  /** Where else the chat's conversation with a CLI is open now, other than in Nexa's own run of it. */
  private async openElsewhere(s: SessionState, provider: ProviderId): Promise<string | null> {
    // Antigravity CLI leaves no sign of where else a conversation is open.
    if (provider === 'antigravity') return null
    const link = s.meta.cli[provider]!
    const own = !!s.run?.alive && s.runProvider === provider
    if (provider === 'claude') {
      const paths = link.configDir ? claudePaths(link.configDir, true) : this.accounts.claudePaths(this.accountFor(s.meta, 'claude'))
      return (await claudeOpenElsewhere(paths.configDir, link.sessionId, own ? s.run!.pid : undefined))?.where ?? null
    }
    // Nexa's own run holds the thread's lock, and so does one about to start.
    if (own || s.starting) return null
    const accountId = this.codexAccount(s.meta)
    return this.providers.openElsewhere('codex', accountId, link.sessionId, link.configDir ?? this.configDirOf('codex', accountId))
  }

  /** Sessions from before the mark: the chat's newest item, which came after what the CLI wrote for it. */
  private syncedSince(s: SessionState, link: CliLink): number {
    return link.synced ?? (s.items ?? []).reduce((max, item) => Math.max(max, item.ts), 0)
  }

  /** What Claude Code's transcript gained since the chat last held it. */
  private async claudeOutside(s: SessionState, project: Project): Promise<{ items: ChatItem[]; last: number } | null> {
    const meta = s.meta
    const link = meta.cli.claude!
    const paths = link.configDir ? claudePaths(link.configDir, true) : this.accounts.claudePaths(this.accountFor(meta, 'claude'))
    const transcript = await findClaudeTranscript(paths.projectsDir, link.sessionId, this.cwdOf(meta, project))
    const info = transcript ? await stat(transcript).catch(() => null) : null
    const since = this.syncedSince(s, link)
    if (!transcript || !info || !since || info.mtimeMs <= since || info.mtimeMs === s.syncedMtime?.claude) return null
    s.syncedMtime = { ...s.syncedMtime, claude: info.mtimeMs }
    return readClaudeChatSince(transcript, since, s.items ?? [])
  }

  /**
   * The turns Codex's thread gained since the chat last held it. Only one process at a time has a
   * thread loaded (codex-presence.ts): what came while Nexa held it is all Nexa's own.
   */
  private async codexOutside(s: SessionState): Promise<{ items: ChatItem[]; last: number } | null> {
    const link = s.meta.cli.codex!
    const accountId = this.codexAccount(s.meta)
    const configDir = link.configDir ?? this.configDirOf('codex', accountId)
    const key = `${configDir}|${link.sessionId}`
    // A thread without a turn has no file yet: looked for again a minute later.
    if (s.rollout?.key !== key || (!s.rollout.path && Date.now() - s.rollout.at > 60_000)) {
      s.rollout = { key, path: await findCodexRollout(codexPaths(configDir).sessionsDir, link.sessionId), at: Date.now() }
    }
    const info = s.rollout.path ? await stat(s.rollout.path).catch(() => null) : null
    const since = this.syncedSince(s, link)
    if (!info || !since || info.mtimeMs <= since || info.mtimeMs === s.syncedMtime?.codex) return null
    s.syncedMtime = { ...s.syncedMtime, codex: info.mtimeMs }
    const history = await this.providers.history('codex', accountId, link.sessionId, since)
    const items = codexTurnsFromOutside(history ?? [], (id) => s.index.has(id), since)
    return items.length ? { items, last: items.reduce((max, item) => Math.max(max, item.ts), since) } : null
  }

  /**
   * The turns Antigravity CLI's conversation gained since the chat last held it: those of prompts made
   * after it (the times of its steps), read back through `session/load`. Nexa's own turns end before
   * the mark (`synced` at each turn's end), so whatever came after it came from outside.
   */
  private async antigravityOutside(s: SessionState): Promise<{ items: ChatItem[]; last: number } | null> {
    const link = s.meta.cli.antigravity!
    const accountId = this.linkAccount(s.meta, 'antigravity')
    const mtime = await conversationMtime(link.configDir ?? this.configDirOf('antigravity', accountId), link.sessionId)
    const since = this.syncedSince(s, link)
    if (mtime === null || !since || mtime <= since || mtime === s.syncedMtime?.antigravity) return null
    s.syncedMtime = { ...s.syncedMtime, antigravity: mtime }
    const items = (await this.providers.history('antigravity', accountId, link.sessionId, since)) ?? []
    return items.length ? { items, last: items.reduce((max, item) => Math.max(max, item.ts), since) } : null
  }

  /** Puts what came from outside into the chat, under one note. The number of items new to it. */
  private async takeOutside(s: SessionState, provider: ProviderId, found: { items: ChatItem[]; last: number }): Promise<number> {
    const meta = s.meta
    const link = meta.cli[provider]!
    const items = s.items ?? []
    const fresh = found.items.filter((item) => !s.index.has(item.id))
    // Only the turn read back, its prompt and answers known: Nexa's own last turn, whose last lines
    // Claude Code wrote after it reported its end. Taken as from outside, it got a note and ended the run.
    if (!fresh.some((item) => item.kind !== 'turn')) {
      link.synced = Math.max(link.synced ?? 0, found.last)
      this.saveSoon()
      return 0
    }
    if (fresh.length && s.run?.alive && s.runProvider === provider) await this.stop(meta.id)
    if (fresh.length) {
      // Turn after turn from a terminal next to Nexa: one note over all of them, as long as nothing
      // came in Nexa between.
      const earlier =
        s.outside?.provider === provider && items.at(-1)?.id === s.outside.lastId ? items[s.index.get(s.outside.noticeId) ?? -1] : undefined
      const prompts = (earlier ? s.outside!.prompts : 0) + fresh.filter((i) => i.kind === 'user').length
      const noticeId = earlier?.id ?? randomUUID()
      const name = PROVIDERS[provider].name
      this.put(s, {
        kind: 'notice',
        id: noticeId,
        ts: earlier?.ts ?? fresh[0]!.ts,
        provider,
        level: 'info',
        text: 'Außerhalb von Nexa weitergeführt',
        detail:
          prompts === 0
            ? `Antworten aus ${name} übernommen`
            : prompts === 1
              ? `Ein Prompt mit Antwort aus ${name} übernommen`
              : `${prompts} Prompts mit Antworten aus ${name} übernommen`,
      })
      s.outside = { provider, noticeId, prompts, lastId: fresh.at(-1)!.id }
    }
    for (const item of found.items) this.put(s, item)
    // seenItems stays: the CLI's own items don't count as unseen anyway, and what the other CLI said
    // before them still has to reach it with the next prompt.
    link.synced = found.last
    const answer = fresh.findLast((i) => i.kind === 'assistant' && !i.parentId && i.text.trim())
    if (answer?.kind === 'assistant') meta.preview = firstLine(answer.text, 100)
    if (fresh.length) meta.updatedAt = Date.now()
    this.saveSoon()
    return fresh.length
  }

  /**
   * The chats whose prompts and answers hold every word of `query`, newest first. An empty query only
   * reads the chats ahead, so the first word typed into the quick open finds them at once.
   */
  async search(query: string): Promise<SessionSearchHit[]> {
    const terms = searchTerms(query)
    const states = [...this.sessions.values()].sort((a, b) => b.meta.updatedAt - a.meta.updatedAt)
    for (const id of this.searchCache.keys()) if (!this.sessions.has(id)) this.searchCache.delete(id)
    const hits: SessionSearchHit[] = []
    await pool(states, 4, async (s) => {
      try {
        const texts = await this.searchTexts(s)
        const hit = terms.length ? findInChat(texts, terms) : null
        if (hit) hits.push({ sessionId: s.meta.id, ...hit })
      } catch (error) {
        console.warn('[sessions] chat could not be searched', s.meta.id, error)
      }
    })
    const order = new Map(states.map((s, i) => [s.meta.id, i]))
    return hits.sort((a, b) => order.get(a.sessionId)! - order.get(b.sessionId)!).slice(0, MAX_SEARCH_HITS)
  }

  /** A chat's prompts and answers for the search: read once, again only after it changed. */
  private searchTexts(s: SessionState): Promise<ChatText[]> {
    const items = s.items
    const last = items?.at(-1)
    // An open chat grows while it runs; one that isn't open changes only through `updatedAt`.
    const stamp = items
      ? `open:${items.length}:${last?.kind === 'assistant' || last?.kind === 'user' ? last.text.length : 0}:${s.meta.updatedAt}`
      : `saved:${s.meta.updatedAt}`
    const cached = this.searchCache.get(s.meta.id)
    if (cached?.stamp === stamp) return cached.texts
    const texts = items ? Promise.resolve(chatTexts(items)) : this.savedItems(s).then(chatTexts)
    const entry = { stamp, texts }
    this.searchCache.set(s.meta.id, entry)
    // A failed read is tried again with the next search.
    texts.catch(() => this.searchCache.get(s.meta.id) === entry && this.searchCache.delete(s.meta.id))
    return texts
  }

  /** The chat each artifact came from, by the id in its link (see `artifactChatMap`). */
  async artifactChats(): Promise<Record<string, string>> {
    const states = [...this.sessions.values()].sort((a, b) => b.meta.updatedAt - a.meta.updatedAt)
    for (const id of this.artifactCache.keys()) if (!this.sessions.has(id)) this.artifactCache.delete(id)
    const none: ArtifactMentions = { published: [], named: [] }
    const found = new Map<string, ArtifactMentions>()
    await pool(states, 4, async (s) => {
      found.set(s.meta.id, await this.artifactsOf(s).catch(() => none))
    })
    return artifactChatMap(states.map((s) => ({ id: s.meta.id, mentions: found.get(s.meta.id) ?? none })))
  }

  /** The artifacts a chat links to: an open one as it is now, a saved one read once until it changes. */
  private artifactsOf(s: SessionState): Promise<ArtifactMentions> {
    if (s.items) return Promise.resolve(artifactLinks(s.items))
    const stamp = `saved:${s.meta.updatedAt}`
    const cached = this.artifactCache.get(s.meta.id)
    if (cached?.stamp === stamp) return cached.mentions
    const mentions = this.savedItems(s).then((items) => artifactLinks(items))
    const entry = { stamp, mentions }
    this.artifactCache.set(s.meta.id, entry)
    mentions.catch(() => this.artifactCache.get(s.meta.id) === entry && this.artifactCache.delete(s.meta.id))
    return mentions
  }

  /** The chats whose agent wrote the file at `path`, the latest write first (the file tree's „Von Chats geändert“). */
  async editedBy(path: string): Promise<FileEditHit[]> {
    const key = folderKey(path)
    for (const id of this.writtenCache.keys()) if (!this.sessions.has(id)) this.writtenCache.delete(id)
    const hits: FileEditHit[] = []
    await pool([...this.sessions.values()], 4, async (s) => {
      const at = (await this.writtenOf(s).catch(() => null))?.get(key)
      if (at !== undefined) hits.push({ sessionId: s.meta.id, at })
    })
    return hits.sort((a, b) => b.at - a.at)
  }

  /** The files a chat's tools wrote: an open one as it is now, a saved one read once until it changes. */
  private writtenOf(s: SessionState): Promise<Map<string, number>> {
    const project = this.projects.get(s.meta.projectId)
    const cwd = project ? this.cwdOf(s.meta, project) : (s.meta.cwd ?? '')
    const windows = process.platform === 'win32'
    if (s.items) return Promise.resolve(writtenFiles(s.items, cwd, windows))
    const stamp = `saved:${s.meta.updatedAt}:${cwd}`
    const cached = this.writtenCache.get(s.meta.id)
    if (cached?.stamp === stamp) return cached.files
    const files = this.savedItems(s).then((items) => writtenFiles(items, cwd, windows))
    const entry = { stamp, files }
    this.writtenCache.set(s.meta.id, entry)
    files.catch(() => this.writtenCache.get(s.meta.id) === entry && this.writtenCache.delete(s.meta.id))
    return files
  }

  /** A Codex thread's chat, read through the app-server of the account whose folder keeps it. */
  private async codexHistory(meta: SessionMeta): Promise<ChatItem[]> {
    const link = meta.cli.codex
    if (!link) return []
    return (await this.providers.history('codex', this.codexAccount(meta), link.sessionId)) ?? []
  }

  /** An Antigravity CLI conversation's chat, read through a process of the account whose folder keeps it. */
  private async antigravityHistory(meta: SessionMeta): Promise<ChatItem[]> {
    const link = meta.cli.antigravity
    if (!link) return []
    return (await this.providers.history('antigravity', this.linkAccount(meta, 'antigravity'), link.sessionId)) ?? []
  }

  /** The account whose folder keeps the chat's Codex thread. */
  private codexAccount(meta: SessionMeta): string {
    return this.linkAccount(meta, 'codex')
  }

  /** The account whose folder keeps the chat's conversation with a CLI. */
  private linkAccount(meta: SessionMeta, provider: ProviderId): string {
    const saved = meta.cli[provider]?.accountId ?? systemAccountId(provider)
    return this.accounts.has(saved) ? saved : this.accountFor(meta, provider)
  }

  /** The chat as saved, without loading it into the session; an imported one not opened yet from its CLI's history. */
  private async savedItems(s: SessionState): Promise<ChatItem[]> {
    // No rewrite of the file: the session may load and write to it meanwhile.
    const items = await this.store.load(s.meta.id, { compact: false })
    const source = s.meta.importedFrom
    if (items.length || !source) return items
    try {
      return s.meta.cli.codex && !s.meta.cli.claude ? await this.codexHistory(s.meta) : await readClaudeChat(source)
    } catch {
      return []
    }
  }

  /**
   * `from`: the message comes from another chat's agent (`sendFromChat`), not from the user.
   * `afterShell`: Nexa's own prompt after the user's `!` commands (`continueAfterShell`); `input.text`
   * only names them in the chat.
   */
  async send(id: string, input: SendInput, from?: PromptSource, afterShell = false): Promise<void> {
    const s = await this.loaded(id)
    const meta = s.meta
    const project = this.projects.get(meta.projectId)
    if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
    const provider = meta.provider
    this.requireEnabled(provider)
    if (!this.providers.isReady(provider)) throw new Error(`${PROVIDERS[provider].name} ist nicht installiert.`)
    const text = input.text.trim()
    if (!text && !input.images?.length) return
    // Before the prompt lands in the chat: the CLI couldn't start on it.
    if (!s.run?.alive) this.requireNotPaused(id)

    // A prompt into the running turn goes with the account that turn runs on: one chosen meanwhile
    // applies from the next turn (`restartForChange`), and copying the conversation now would end it.
    const steering = !!s.run?.alive && s.runProvider === provider && !!s.runAccount && (s.runtime.status === 'running' || s.runtime.status === 'waiting')
    const accountId = steering ? s.runAccount! : await this.useAccount(s, provider, this.cwdOf(meta, project))
    // The commands the user ran with `!` since their last prompt go with this one, as in Claude Code's bash mode.
    const since = Math.max(meta.contextFrom ?? 0, s.items.findLastIndex((i) => i.kind === 'user') + 1)
    const shells = s.items.slice(since).filter((i): i is ToolItem => i.kind === 'tool' && !!i.byUser)
    const shellContext = userShellContext(shells)
    // Meanwhile a prompt of the user's took the commands along, or a turn began: it has them already.
    if (afterShell && (!shellContext || this.atWork(s))) return
    // A prompt ends the wait for a limit's reset: the chat goes on now. The guess at it is done with.
    if (s.runtime.resume || s.runtime.suggestion) {
      const { resume: _ended, suggestion: _guess, ...runtime } = s.runtime
      this.setRuntime(s, runtime)
    }
    // Files the user rewound since: what the CLI remembers having written is gone.
    const rewound = rewindContext(s.items.slice(since).filter((i): i is NoticeItem => i.kind === 'notice' && !!i.rewind))
    // What pages of MCP tools in the chat want the agent to know: once, with this prompt.
    const pages = s.appContexts?.size ? [...s.appContexts] : []
    const appContext = mcpAppContext(pages.map(([, page]) => page))
    // What this CLI hasn't seen of the chat yet (another CLI answered meanwhile); nothing from before a `/clear`.
    const link = meta.cli[provider]
    // Prompts that came while the CLI worked but never reached it (it ended first): they go with this one.
    const undelivered = s.items.slice(meta.contextFrom ?? 0).filter((i): i is UserItem => i.kind === 'user' && !!i.undelivered)
    const missed = undeliveredContext(undelivered)
    const images = [...undelivered.flatMap((u) => u.images ?? []), ...(input.images ?? [])]
    const unseen = s.items
      .slice(Math.max(link?.seenItems ?? 0, meta.contextFrom ?? 0))
      .filter((i) => (i.provider !== provider || !link) && !shells.includes(i as ToolItem) && !undelivered.includes(i as UserItem))
    const context = unseen.length && s.items.length ? handoffContext(unseen, provider) : null

    // Into a turn of the same CLI that still runs: it doesn't wait for the answer to end.
    const status = s.runtime.status
    const steer = !!s.run?.alive && s.runProvider === provider && (status === 'running' || status === 'waiting')
    const user: UserItem = {
      kind: 'user',
      id: randomUUID(),
      ts: Date.now(),
      provider,
      text,
      images: input.images?.length ? input.images : undefined,
      ...(steer ? { steer: true } : {}),
      ...(from?.origin ? { from: from.origin } : {}),
      ...(from?.reports ? { reports: from.reports } : {}),
      ...(afterShell ? { afterShell: true } : {}),
    }
    s.chatChain = from?.chain ?? 0
    // Into the chat where the CLI takes it up (`taken`), as in the CLIs: until then it waits below.
    if (steer) this.setRuntime(s, { ...s.runtime, queued: [...(s.runtime.queued ?? []), user] })
    else this.put(s, user)
    // The folders as they are before the prompt; a prompt into the running turn is part of its prompt's.
    const checkpoint = steer ? null : this.beginCheckpoint(s, user.id, this.cwdOf(meta, project))
    // The first line stands until the model's title comes (autoTitle), or for good when that's off.
    // After a `/clear` the chat is about something new: its first prompt names it again, unless the user did.
    const first = !afterShell && meta.titleSource === 'auto' && s.items.slice(meta.contextFrom ?? 0).filter((i) => i.kind === 'user').length === 1
    if (first) meta.title = firstLine(text, 60) || 'Bild'
    if (!afterShell) meta.preview = firstLine(text, 100)
    meta.updatedAt = Date.now()
    this.saveSoon()
    void this.projects.touch(project.id)

    s.sending = (s.sending ?? 0) + 1
    let run: AgentRun | null
    try {
      run = await this.deliver(s, user, checkpoint, accountId, () => {
        if (context) {
          this.put(s, { kind: 'notice', id: randomUUID(), ts: Date.now(), provider, level: 'info', text: `${PROVIDERS[provider].name} übernimmt den Chat`, detail: 'Mit dem bisherigen Verlauf als Kontext' })
        }
        const message = afterShell
          ? AFTER_SHELL_MESSAGE
          : from?.reports
            ? teamMessage(from.reports, text)
            : from?.origin
              ? chatMessage(from.origin, text, meta.helper?.of === from.origin.sessionId && !from.origin.device)
              : text
        // The chats the user named with `#`, by id: only a run with the chat tools can reach them.
        const chatTools = !from && !afterShell && !!s.mcpToken && nexaCategoryOn(this.settings().tools, 'chat')
        const chatRefs = chatTools ? chatRefContext(text, this.peerChats(), id) : null
        const team = chatTools && this.teamsOn() && !meta.helper ? this.teamModeNews(s, provider) : null
        return {
          id: user.id,
          text: [context, missed, shellContext, rewound, appContext, chatRefs, team, message].filter(Boolean).join('\n\n'),
          images: images.length ? images : input.images,
        }
      })
    } finally {
      s.sending = Math.max(0, (s.sending ?? 1) - 1)
    }
    if (!run) return
    // Only what went: a page that said something new meanwhile keeps it for the next prompt.
    for (const [itemId, page] of pages) if (s.appContexts?.get(itemId) === page) s.appContexts.delete(itemId)
    for (const item of undelivered) {
      const { undelivered: _, ...delivered } = item
      this.put(s, delivered)
    }
    if (first && text && this.settings().chat.autoTitles) void this.autoTitle(s, run, text)
  }

  /** „Team“ or „Allein“ for the CLI, when it doesn't know yet; „Allein“ goes without saying at first. */
  private teamModeNews(s: SessionState, provider: ProviderId): string | null {
    const on = !!s.meta.team
    const told = s.teamTold?.provider === provider ? s.teamTold.on : false
    if (on === told) return null
    s.teamTold = { provider, on }
    return teamModeContext(on)
  }

  /**
   * Starts (or takes) the chat's run and hands it the prompt `build` makes (after the start: it needs
   * the run's tools), once the checkpoint before it is taken. A stop meanwhile (the user, an edit, a
   * pause, the chat deleted) ends that run: the prompt didn't reach it then and is marked so
   * (`undelivered`), to go with the next one; null.
   */
  private async deliver(
    s: SessionState,
    user: UserItem,
    checkpoint: Promise<void> | null,
    accountId: string,
    build: () => Parameters<AgentRun['send']>[0],
  ): Promise<AgentRun | null> {
    try {
      const run = await this.ensureRun(s, accountId)
      const generation = s.generation
      const prompt = build()
      // Not before the checkpoint: the agent would change files before they are kept.
      await checkpoint
      if (s.generation !== generation || s.run !== run || !run.alive) throw new RunCancelled()
      await run.send(prompt)
      return run
    } catch (error) {
      if (error instanceof RunCancelled) {
        this.notDelivered(s, user)
        return null
      }
      // It never reached the CLI: it stays in the chat as written, as any prompt that failed.
      this.takeQueued(s, user.id)
      throw error
    }
  }

  /** A prompt whose run ended before it got it: it goes with the next prompt, as the queued ones do. */
  private notDelivered(s: SessionState, user: UserItem): void {
    if (this.sessions.get(s.meta.id) !== s) return
    // One that waited in the queue: `stop` let it go already (`releaseQueued`).
    const queued = this.unqueue(s, user.id)
    const at = s.index.get(user.id)
    const item = queued ?? (at === undefined ? undefined : s.items?.[at])
    if (item?.kind !== 'user' || item.undelivered) return
    this.put(s, { ...item, undelivered: true })
    this.notice(
      s.meta.id,
      `Der Prompt kam nicht mehr bei ${PROVIDERS[item.provider].name} an`,
      'Der Chat wurde angehalten, bevor die CLI ihn bekam. Er geht mit dem nächsten Prompt mit.',
      'warning',
    )
  }

  /** The chats as the agents of other chats see them, the newest first. */
  peerChats(): PeerChat[] {
    return this.list().map((meta) => {
      const project = this.projects.get(meta.projectId)
      return {
        id: meta.id,
        title: meta.title,
        provider: meta.provider,
        projectId: meta.projectId,
        project: project?.name ?? '',
        folder: project ? this.cwdOf(meta, project) : (meta.cwd ?? ''),
        status: this.sessions.get(meta.id)?.runtime.status ?? 'idle',
        updatedAt: meta.updatedAt,
        archived: !!meta.archived,
        ...(meta.helper ? { helperOf: meta.helper.of } : {}),
      }
    })
  }

  /**
   * The CLI a chat runs with and its account (Nexa's `limits` tool): the running CLI's, else those its
   * next prompt goes with. Null for a chat that is gone.
   */
  chatAccount(id: string): { provider: ProviderId; accountId: string } | null {
    const s = this.sessions.get(id)
    if (!s) return null
    if (s.run?.alive && s.runProvider && s.runAccount) return { provider: s.runProvider, accountId: s.runAccount }
    return { provider: s.meta.provider, accountId: this.accountFor(s.meta, s.meta.provider) }
  }

  /** Where the user's terminal beside a chat starts, and the account whose login it gets: the chat's CLI's. */
  terminalTarget(id: string): { cwd: string; accountId: string } {
    const s = this.sessions.get(id)
    if (!s) throw new Error('Den Chat gibt es nicht mehr.')
    const project = this.projects.get(s.meta.projectId)
    if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
    return { cwd: this.cwdOf(s.meta, project), accountId: this.chatAccount(id)!.accountId }
  }

  /**
   * A message of one chat's agent to another chat: it goes in like a prompt (into the running turn, or
   * starting the CLI), marked with where it came from. Refused after `MAX_CHAT_CHAIN` messages between
   * chats in a row without the user.
   */
  async sendFromChat(fromId: string, toId: string, text: string): Promise<void> {
    if (fromId === toId) throw new Error('This is the chat you are in; a chat cannot send to itself.')
    const sender = this.get(fromId)
    const target = this.get(toId)
    const helper = target.meta.helper?.of === fromId && this.teamsOn() ? target.meta.helper : null
    const chain = this.nextChain(sender, !!helper || sender.meta.helper?.of === toId)
    if (helper) {
      this.requireTeamUsage(this.chatAccount(toId)!)
      if (!this.atWork(target)) this.requireFreeHelper(fromId, toId)
    }
    const origin: ChatOrigin = { sessionId: fromId, title: sender.meta.title, provider: sender.runProvider ?? sender.meta.provider }
    // Before it goes: a helper may be done, or fail, before `send` is back.
    if (helper) this.setHelper(toId, { ...helper, awaiting: true })
    try {
      await this.send(toId, { text }, { origin, chain })
    } catch (error) {
      // The coordinator hears of it right here.
      if (helper) this.setHelper(toId, helper)
      throw error
    }
  }

  /** Helpers are on: a part of the chat tools (`tools.teams`). */
  teamsOn(): boolean {
    const { tools } = this.settings()
    return tools.teams && nexaCategoryOn(tools, 'chat')
  }

  /** How many messages between chats led to the chat since the user last wrote in one of them. */
  chainOf(id: string): number {
    return this.sessions.get(id)?.chatChain ?? 0
  }

  /** What the helper `id` keeps about its coordinator. */
  setHelper(id: string, helper: HelperLink): void {
    const s = this.sessions.get(id)
    if (!s) return
    s.meta.helper = helper
    this.saveSoon()
  }

  /** Nexa's own prompt to a coordinator about its helpers (services/team-reports.ts). */
  async sendReports(id: string, text: string, reports: HelperReportRef[], chain: number): Promise<void> {
    await this.send(id, { text }, { reports, chain })
  }

  /** The account the chat works with has used a limit as far as the user lets teams go (`tools.teamUsagePercent`). */
  teamUsageReached(id: string): boolean {
    const account = this.chatAccount(id)
    return !!account && usedPercent(this.providers.usage().find((u) => u.accountId === account.accountId)?.windows ?? []) >= this.settings().tools.teamUsagePercent
  }

  private requireTeamUsage({ provider, accountId }: { provider: ProviderId; accountId: string }): void {
    const max = this.settings().tools.teamUsagePercent
    const used = usedPercent(this.providers.usage().find((u) => u.accountId === accountId)?.windows ?? [])
    if (used >= max) {
      throw new Error(
        `Nexa stopped this: ${Math.round(used)} % of a limit of the ${PROVIDERS[provider].name} account is used, and the user lets helpers work only up to ${max} %. Tell your user what is open, or have a helper with another CLI do it.`,
      )
    }
  }

  /** The place in a chain of messages between chats that a message from this chat takes. */
  private nextChain(sender: SessionState, team = false): number {
    const chain = (sender.chatChain ?? 0) + 1
    const max = team ? MAX_TEAM_CHAIN : MAX_CHAT_CHAIN
    if (chain > max) {
      throw new Error(
        `Nexa stopped this: ${max} messages between chats in a row without the user. Tell your user what is open; the chain starts anew once they write in a chat.`,
      )
    }
    return chain
  }

  /**
   * A new chat that one chat's agent starts, in its own project and folder, with the default account,
   * model and permissions of the CLI; its first prompt is the message. As a `helper` it stays tied to
   * the chat that started it (shared/team.ts), on request in a worktree of its own, branched from the
   * commit that chat works on.
   */
  async newFromChat(fromId: string, input: NewChatInput): Promise<SessionMeta> {
    const sender = this.get(fromId)
    this.requireNoHelper(sender)
    if (input.worktree && !input.helper) throw new Error('worktree goes with helper: true.')
    // Refused before there is a chat: an empty one in the sidebar would only be in the way.
    this.nextChain(sender, input.helper)
    if (!this.providers.isReady(input.provider)) throw new Error(`${PROVIDERS[input.provider].name} is not installed.`)
    if (!input.helper) return this.startFromChat(sender, input)
    this.requireHelpers(fromId, [input.provider])
    this.startingHelpers.set(fromId, (this.startingHelpers.get(fromId) ?? 0) + 1)
    try {
      return await this.startFromChat(sender, input)
    } finally {
      const left = (this.startingHelpers.get(fromId) ?? 1) - 1
      if (left > 0) this.startingHelpers.set(fromId, left)
      else this.startingHelpers.delete(fromId)
    }
  }

  /** One level only: helpers that start helpers used up whole limits in other tools. */
  private requireNoHelper(sender: SessionState): void {
    if (sender.meta.helper && this.sessions.has(sender.meta.helper.of)) {
      throw new Error('This chat is a helper of another one, and helpers do not start chats. Tell the chat that started you what else is needed.')
    }
  }

  /** Whether chat `fromId` may start helpers with these CLIs now, all of them; asked also before the user is (`team_start`). */
  requireHelpers(fromId: string, providers: readonly ProviderId[]): void {
    this.requireNoHelper(this.get(fromId))
    if (!this.teamsOn()) throw new Error("The user turned helpers off in Nexa's settings.")
    for (const provider of new Set(providers)) {
      if (!this.providers.isReady(provider)) throw new Error(`${PROVIDERS[provider].name} is not installed.`)
      this.requireTeamUsage({ provider, accountId: this.accounts.resolve(provider, undefined, this.providers.defaultAccount(provider)) })
    }
    this.requireFreeHelper(fromId, undefined, providers.length)
  }

  /** `more` helpers of the chat may work now besides those that do (`tools.teamHelpers`); `toId`: the one that would. */
  private requireFreeHelper(fromId: string, toId?: string, more = 1): void {
    // One being started is counted already.
    if (toId && this.sessions.get(toId)?.starts) return
    const max = this.settings().tools.teamHelpers
    // Those on their way count too: an agent asks for several at once.
    const working =
      [...this.sessions.values()].filter((s) => s.meta.helper?.of === fromId && !s.starts && this.atWork(s)).length + (this.startingHelpers.get(fromId) ?? 0)
    if (working + more > max) {
      throw new Error(`Nexa stopped this: ${working} helpers of this chat are at work, and the user allows ${max} at a time. ${more > 1 ? `Start ${working < max ? `at most ${max - working}` : 'none'} now` : 'Nexa tells you when one is done'}; go on with the next one then.`)
    }
  }

  private async startFromChat(sender: SessionState, input: NewChatInput): Promise<SessionMeta> {
    const title = input.title?.trim()
    const meta = await this.create({
      projectId: sender.meta.projectId,
      cwd: sender.meta.cwd,
      provider: input.provider,
      ...(input.worktree ? { worktree: helperWorktreeName(title), worktreeBase: 'head' as const } : {}),
    })
    const s = this.get(meta.id)
    if (title) {
      meta.title = title
      meta.titleSource = 'user'
    }
    if (input.helper) {
      meta.helper = { of: sender.meta.id }
      s.starts = true
    }
    try {
      // Should the CLI fail to start, the chat stays with the message and the error, as one the user started.
      await this.sendFromChat(sender.meta.id, meta.id, input.text)
    } finally {
      delete s.starts
    }
    return meta
  }

  /**
   * What a message of this chat to a chat on another device carries (Remote Control, `chats.send`):
   * where it comes from and its place in the chain, refused past `MAX_CHAT_CHAIN` as here. The
   * receiving device keeps the place, so that the limit holds across devices.
   */
  chatOrigin(fromId: string): { origin: ChatOrigin; chain: number } {
    const sender = this.get(fromId)
    const chain = this.nextChain(sender)
    return { origin: { sessionId: fromId, title: sender.meta.title, provider: sender.runProvider ?? sender.meta.provider }, chain }
  }

  /**
   * A new chat that the agent of a chat on another device starts here (`chats.new`), in `projectId`
   * with the defaults of the CLI as `newFromChat`; its first prompt is the message, marked with `from`.
   */
  async newFromDevice(input: { projectId: string; provider: ProviderId; text: string; title?: string }, from: { origin: ChatOrigin; chain: number }): Promise<SessionMeta> {
    if (!this.providers.isReady(input.provider)) throw new Error(`${PROVIDERS[input.provider].name} is not installed.`)
    const meta = await this.create({ projectId: input.projectId, provider: input.provider })
    const title = input.title?.trim()
    if (title) {
      meta.title = title
      meta.titleSource = 'user'
    }
    await this.send(meta.id, { text: input.text }, from)
    return meta
  }

  /**
   * The title the CLI gives the chat by its first prompt, in place of the prompt's first line; it
   * keeps it as the conversation's name too. Not when the chat was named meanwhile.
   */
  private async autoTitle(s: SessionState, run: AgentRun, prompt: string): Promise<void> {
    if (!run.title) return
    const placeholder = s.meta.title
    const title = await run.title(prompt).catch((error: unknown) => {
      console.warn('[sessions] no title from the model', error)
      return null
    })
    const meta = s.meta
    if (!title || meta.titleSource !== 'auto' || meta.title !== placeholder || this.sessions.get(meta.id) !== s) return
    meta.title = title
    this.saveSoon()
  }

  /** A prompt sent while the CLI worked joins the chat where the CLI took it up. */
  private takeQueued(s: SessionState, id: string): void {
    const user = this.unqueue(s, id)
    if (user) this.put(s, { ...user, ts: Date.now() })
  }

  /** Out of the prompts that wait for the CLI; the one taken out, if it waited. */
  private unqueue(s: SessionState, id: string): UserItem | null {
    const queued = s.runtime.queued
    const user = queued?.find((u) => u.id === id)
    if (!user) return null
    const rest = queued!.filter((u) => u !== user)
    const { queued: _, ...runtime } = s.runtime
    this.setRuntime(s, rest.length ? { ...runtime, queued: rest } : runtime)
    return user
  }

  /**
   * The user's prompts that wait for the CLI, taken back to change them (↑ in the composer, as in
   * Claude Code), oldest first. One the CLI took up meanwhile stays; so do messages of other chats'
   * agents, which aren't the user's to change.
   */
  async withdrawQueued(id: string): Promise<UserItem[]> {
    const s = this.get(id)
    const run = s.run
    const own = (s.runtime.queued ?? []).filter((u) => isUserPrompt(u))
    const back: UserItem[] = []
    for (const user of own) {
      if (!run?.alive || !run.withdraw || !(await run.withdraw(user.id).catch(() => false))) continue
      const taken = this.unqueue(s, user.id)
      if (!taken) continue
      back.push(taken)
      for (const image of taken.images ?? []) (s.recalledImages ??= new Set()).add(folderKey(image))
    }
    return back
  }

  /** A prompt the CLI let go without taking it up: in the chat as written, it goes with the next prompt. */
  private dropQueued(s: SessionState, id: string): void {
    const user = this.unqueue(s, id)
    if (!user) return
    this.put(s, { ...user, undelivered: true })
    this.notice(s.meta.id, `Eine Nachricht kam nicht bei ${PROVIDERS[user.provider].name} an`, 'Die CLI hat sie verworfen. Sie geht mit dem nächsten Prompt mit.', 'warning')
  }

  /**
   * Prompts the CLI never took up (it ended): into the chat as written, marked, so that they go to the
   * CLI with the chat's next prompt. A message of another chat's agent was promised to be taken up.
   */
  private releaseQueued(s: SessionState): void {
    const queued = s.runtime.queued
    if (!queued?.length) return
    const { queued: _, ...runtime } = s.runtime
    s.runtime = runtime
    for (const user of queued) this.put(s, { ...user, undelivered: true })
    const cli = PROVIDERS[queued[0]!.provider].name
    this.notice(
      s.meta.id,
      queued.length === 1 ? `Eine Nachricht kam nicht mehr bei ${cli} an` : `${queued.length} Nachrichten kamen nicht mehr bei ${cli} an`,
      'Die CLI endete, bevor sie sie aufnahm. Sie gehen mit dem nächsten Prompt mit.',
      'warning',
    )
  }

  /** The account a CLI answers this chat with: the chosen one, else the one its conversation lies with, else the default. */
  private requireEnabled(provider: ProviderId): void {
    if (!this.settings()[provider].enabled) throw new Error(`${PROVIDERS[provider].name} ist in den Einstellungen ausgeschaltet (Einstellungen › CLIs).`)
  }

  /** The account the chat's next prompt to a CLI goes with, if it is signed in. */
  private requireSignedIn(meta: SessionMeta, provider: ProviderId): string {
    const accountId = this.accountFor(meta, provider)
    const account = this.accounts.get(accountId)
    if (account.kind !== 'system' && account.authState === 'missing') {
      throw new Error(`„${account.name}“ ist nicht angemeldet. Melde dich unter Einstellungen → Accounts an.`)
    }
    return accountId
  }

  private accountFor(meta: SessionMeta, provider: ProviderId): string {
    const link = meta.cli[provider]
    const chosen = meta.accounts?.[provider] ?? (link ? (link.accountId ?? systemAccountId(provider)) : undefined)
    return this.accounts.resolve(provider, chosen, this.providers.defaultAccount(provider))
  }

  /**
   * Settles the account of the next prompt. A conversation that lies with another account is
   * copied to it first; when that isn't possible the CLI starts anew with the chat as context.
   */
  private async useAccount(s: SessionState, provider: ProviderId, cwd: string): Promise<string> {
    const meta = s.meta
    const accountId = this.requireSignedIn(meta, provider)
    meta.accounts = { ...meta.accounts, [provider]: accountId }
    const link = meta.cli[provider]
    const from = link ? (link.accountId ?? systemAccountId(provider)) : null
    if (link && from !== accountId) {
      const moved = await this.transfer(provider, from!, accountId, link, cwd).catch((error) => {
        console.warn('[sessions] conversation could not be copied', error)
        return false
      })
      if (moved) {
        link.accountId = accountId
        link.configDir = this.configDirOf(provider, accountId)
      } else delete meta.cli[provider]
      this.put(s, { kind: 'notice', id: randomUUID(), ts: Date.now(), provider, level: 'info', text: `Weiter mit Account „${this.accounts.get(accountId).name}“`, detail: moved ? undefined : 'Mit dem bisherigen Verlauf als Kontext' })
      this.saveSoon()
    }
    // Before the CLI starts with `--resume` (or `thread/resume`), it must find the conversation; when it
    // is gone, the chat goes on with its history as context instead of failing.
    const kept = meta.cli[provider]
    const running = s.run?.alive && s.runProvider === provider && s.runAccount === accountId
    if (kept && !running && !(await this.locate(provider, accountId, kept, cwd).catch(() => true))) {
      delete meta.cli[provider]
      this.put(s, { kind: 'notice', id: randomUUID(), ts: Date.now(), provider, level: 'info', text: `Unterhaltung von ${PROVIDERS[provider].name} nicht gefunden`, detail: 'Weiter mit dem bisherigen Verlauf als Kontext' })
      this.saveSoon()
    }
    const forked = meta.cli[provider]
    if (provider === 'antigravity' && forked?.fork && !running) await this.forkAntigravity(s, accountId, forked)
    return accountId
  }

  /**
   * ACP can't fork a conversation: a chat branched off (or a prompt edited) goes on with a copy of
   * Antigravity CLI's conversation under a new id, without the prompts made from `fork.at` (a time) on.
   * Without a copy it starts anew, with the chat as context.
   */
  private async forkAntigravity(s: SessionState, accountId: string, link: CliLink): Promise<void> {
    const dir = this.configDirOf('antigravity', accountId)
    const id = randomUUID()
    const before = link.fork?.at ? Number(link.fork.at) : undefined
    const copied = await copyConversation({ dir: link.configDir ?? dir, id: link.sessionId }, { dir, id }, Number.isFinite(before) ? before : undefined).catch((error) => {
      console.warn('[sessions] Antigravity conversation could not be copied', error)
      return false
    })
    if (copied) {
      s.meta.cli.antigravity = { sessionId: id, seenItems: link.seenItems, accountId, configDir: dir, ...(link.synced ? { synced: link.synced } : {}) }
    } else {
      delete s.meta.cli.antigravity
      this.put(s, { kind: 'notice', id: randomUUID(), ts: Date.now(), provider: 'antigravity', level: 'info', text: 'Unterhaltung von Antigravity CLI nicht abgezweigt', detail: 'Weiter mit dem bisherigen Verlauf als Kontext' })
    }
    this.saveSoon()
  }

  /** The config folder the account's CLI starts with: where it saves and looks for conversations. */
  private configDirOf(provider: ProviderId, accountId: string): string {
    if (provider === 'antigravity') return this.accounts.antigravityPaths(accountId).dir
    return provider === 'claude' ? this.accounts.claudePaths(accountId).configDir : this.accounts.codexPaths(accountId).configDir
  }

  /** Whether the account's CLI finds the conversation of `link`, copied from the folder it was saved in if need be. */
  private async locate(provider: ProviderId, accountId: string, link: CliLink, cwd: string): Promise<boolean> {
    if (provider === 'antigravity') return antigravityResumable(this.accounts.antigravityPaths(accountId).dir, link.sessionId)
    if (provider === 'claude') return ensureClaudeSession(this.accounts.claudePaths(accountId), link.configDir, link.sessionId, cwd)
    const { found, copiedTo } = await ensureCodexThread(this.accounts.codexPaths(accountId), link.configDir, link.sessionId, link.resumePath)
    if (copiedTo) link.resumePath = copiedTo
    return found
  }

  /** Copies the CLI's conversation from one account's folder (or the one it was saved in) to another's. */
  private async transfer(provider: ProviderId, from: string, to: string, link: CliLink, cwd: string): Promise<boolean> {
    if (!this.accounts.has(from) && !link.configDir) return false
    if (provider === 'antigravity') {
      const source = link.configDir ?? this.configDirOf(provider, from)
      const target = this.configDirOf(provider, to)
      return folderKey(source) === folderKey(target) || copyConversation({ dir: source, id: link.sessionId }, { dir: target, id: link.sessionId })
    }
    if (provider === 'claude') {
      const source = link.configDir ? claudePaths(link.configDir, true) : this.accounts.claudePaths(from)
      return copyClaudeSession(source, this.accounts.claudePaths(to), link.sessionId, cwd)
    }
    const source = link.configDir ? codexPaths(link.configDir).sessionsDir : this.accounts.codexPaths(from).sessionsDir
    const path = await copyCodexThread(source, this.accounts.codexPaths(to).sessionsDir, link.sessionId, link.resumePath)
    if (!path) return false
    link.resumePath = path
    return true
  }

  private async ensureRun(s: SessionState, accountId: string): Promise<AgentRun> {
    const provider = s.meta.provider
    if (s.run?.alive && s.runProvider === provider && s.runAccount === accountId) return s.run
    if (s.starting) return s.starting
    this.requireNotPaused(s.meta.id)
    if (s.run) {
      const old = s.run
      s.run = null
      await old.stop().catch(() => undefined)
    }
    s.starting = this.startRun(s, provider, accountId).finally(() => (s.starting = null))
    return s.starting
  }

  private async startRun(s: SessionState, provider: ProviderId, accountId: string): Promise<AgentRun> {
    const meta = s.meta
    const project = this.projects.get(meta.projectId)
    if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
    const settings = this.settings()
    const cwd = this.cwdOf(meta, project)
    const generation = ++s.generation
    const current = () => s.generation === generation
    const tools = settings.tools
    const savedIn = this.configDirOf(provider, accountId)
    let mcp: RunOptions['mcp']
    if (nexaToolsOn(tools) && this.mcp.running) {
      // A token of its own for every run, Claude's and Codex's: it says whose browser the browser tools drive.
      if (s.mcpToken) this.mcp.revoke(s.mcpToken)
      // Antigravity CLI may report an MCP call without its arguments: the server keeps them for the run.
      const calls = provider === 'antigravity' ? new McpCallLog() : undefined
      s.mcpToken = this.mcp.grant({ sessionId: meta.id, calls })
      mcp = { url: this.mcp.url, token: s.mcpToken, ...this.toolGrant(tools), calls }
    }
    // A CLI in WSL names its files by their Linux paths: the chat keeps them as Windows reaches them.
    const wsl = wslLocation(cwd)
    const sink: RunSink = {
      item: (raw) => {
        const onHost = wsl ? itemOnHost(raw, wslPathsOf(wsl.distro)) : raw
        // The usage page tells turns apart by account and shows the context they ended with.
        const item: ChatItem =
          onHost.kind === 'turn'
            ? { ...onHost, accountId: onHost.accountId ?? accountId, ...(!onHost.context && s.runtime.context ? { context: { ...s.runtime.context } } : {}) }
            : onHost
        const fresh = !s.index.has(item.id)
        // Before the turn's own runtime report, which clears when it started.
        const busyMs = item.kind === 'turn' ? (item.durationMs ?? (s.runtime.turnStartedAt ? Date.now() - s.runtime.turnStartedAt : 0)) : 0
        this.put(s, item)
        if ((item.kind === 'agent' && item.background) || (item.kind === 'tool' && item.shell?.background)) this.countBackground(s)
        if (item.kind === 'tool') this.emit('tool', meta.id, item, cwd)
        if (item.kind === 'interaction' && item.state === 'pending' && fresh && current()) {
          this.emit('attention', meta.id, { kind: 'input', provider, request: item.request, itemId: item.id })
        }
        if (item.kind === 'turn') {
          // A turn cut off may leave its answer „streaming“ (the CLI sends no end for it).
          if (item.status === 'interrupted') this.settleItems(s, true)
          this.emit('turnEnded', meta.id)
          // A prompt that waited starts its turn now: its checkpoint begins where this one ends.
          void this.endCheckpoint(s, item.id, s.runtime.queued?.[0]?.id)
          if (current() && item.status !== 'interrupted') {
            if (item.limit) this.emit('attention', meta.id, { kind: 'limit', provider, accountId, message: item.error ?? null })
            // Prompts wait: the CLI goes on with them right away, it isn't done.
            else if (!s.runtime.queued?.length) {
              this.emit('attention', meta.id, { kind: 'done', provider, accountId, busyMs, answer: turnAnswer(s.items ?? []), ...(item.error ? { error: item.error } : {}) })
            }
          }
          // Not while prompts wait: „Jetzt senden“ cut the turn off to go on with them.
          if (current() && item.status === 'interrupted' && !s.runtime.queued?.length) this.emit('ended', meta.id, null)
          const link = meta.cli[provider]
          if (link) {
            link.seenItems = s.items?.length ?? 0
            // What the CLI wrote to its conversation up to here is in the chat already.
            link.synced = Date.now()
          }
          meta.updatedAt = Date.now()
          this.saveSoon()
          // Not while prompts wait: the CLI starts on them right away, a restart would lose them.
          if (s.restartAfterTurn && current() && !s.runtime.queued?.length) {
            s.restartAfterTurn = false
            // After the turn's own reports: the next prompt resumes with what changed.
            setTimeout(() => void this.stop(meta.id).catch(() => undefined), 0)
          }
          if (current() && !s.runtime.queued?.length && (this.afterTurnTasks.has(meta.id) || this.paused?.by === meta.id)) {
            const stopped = item.status === 'interrupted'
            setTimeout(() => void this.turnOver(meta.id, stopped), 0)
          }
        } else if (item.kind === 'assistant' && !item.streaming && !item.parentId && item.text.trim()) {
          meta.preview = firstLine(item.text, 100)
        }
      },
      delta: (itemId, field, text) => this.delta(s, itemId, field, text),
      runtime: (patch) => {
        if (current()) this.setRuntime(s, { ...s.runtime, ...patch })
      },
      contextDetail: (detail) => {
        // The count after a turn belongs to it: the usage page splits what its context held by kind.
        const last = s.items?.findLast((i) => i.kind === 'turn' || i.kind === 'user')
        if (last?.kind === 'turn' && last.provider === provider && detail.at - last.ts < 2 * 60_000) this.put(s, { ...last, context: turnContextOf(detail) })
      },
      cliSession: (sessionId) => {
        const link = meta.cli[provider]
        const same = link?.sessionId === sessionId
        // The fork of another chat's conversation has seen what that one had seen.
        const forked = !!link?.fork && !same
        meta.cli[provider] = {
          sessionId,
          seenItems: same || forked ? link!.seenItems : (s.items?.length ?? 0),
          accountId,
          configDir: savedIn,
          ...(same && link.resumePath ? { resumePath: link.resumePath } : {}),
          ...(same && link.synced ? { synced: link.synced } : {}),
        }
        this.saveSoon()
      },
      usage: (usage) => this.providers.setUsage(accountId, usage),
      taken: (promptId) => {
        if (current()) this.takeQueued(s, promptId)
      },
      dropped: (promptId) => {
        if (current()) this.dropQueued(s, promptId)
      },
      exited: (error) => {
        if (!current()) return
        const cut = this.inWork(s)
        this.cancelCalls(meta.id)
        this.markOwn(s, provider)
        s.run = null
        s.runProvider = null
        s.runAccount = null
        // Lines the CLI wrote before it ended may still come: they change nothing any more.
        s.generation++
        this.settleItems(s)
        this.releaseQueued(s)
        this.setRuntime(s, this.atRest(s, { status: error ? 'error' : 'idle', error }))
        this.turnCutOff(meta.id)
        if (cut) this.emit('ended', meta.id, error ?? `${PROVIDERS[provider].name} ended in the middle of its work.`)
      },
    }
    try {
      const options = await wslRunOptions({
          sessionId: meta.id,
          cwd,
          model: meta.model || undefined,
          effort: meta.effort || undefined,
          ultracode: provider === 'claude' ? meta.ultracode : undefined,
          permissionMode: meta.permissionMode,
          resumeId: meta.cli[provider]?.sessionId,
          resumePath: meta.cli[provider]?.resumePath,
          fork: meta.cli[provider]?.fork,
          account: this.accounts.env(accountId),
          instructions: [
            sessionInstructions({
              renderTools: !!mcp && nexaCategoryOn(tools, 'render'),
              browserTools: !!mcp && nexaCategoryOn(tools, 'browser'),
              chatTools: !!mcp && nexaCategoryOn(tools, 'chat'),
              askTool: !!mcp && nexaToolOn(tools, 'ask_user'),
              notifyTool: !!mcp && nexaToolOn(tools, 'notify'),
              scheduledTask: meta.scheduledTask?.name,
              teams: !!mcp && this.teamsOn() && !meta.helper,
              helperOf: mcp && meta.helper ? this.sessions.get(meta.helper.of)?.meta.title : undefined,
              projectName: project.name,
            }),
            // The user's own for the project and the separators around it (`prompts.md`).
            folderPromptText(await this.projects.promptsFor(project.id)),
          ]
            .filter(Boolean)
            .join('\n\n'),
          mcp,
          noChrome: !!mcp && nexaCategoryOn(tools, 'browser') && tools.noClaudeInChrome,
          mcpOff: project.mcpOff?.[provider],
          dirs: meta.dirs,
          promptSuggestions: this.settings().chat.promptSuggestions,
          todos: provider === 'claude' ? mainTodos(s.items) : undefined,
          agents: provider === 'claude' ? chatAgents(s.items) : undefined,
          extraArgs: [...this.accounts.extraArgs(accountId), ...(meta.cliArgs?.[provider] ?? [])],
      })
      const run = await this.providers.get(provider).start(options, sink)
      // Stopped, restarted or deleted while it started: nothing would hear of this run any more, and a
      // prompt sent to it would work on unseen (and on files of a chat that is gone).
      if (!current() || this.sessions.get(meta.id) !== s) {
        await run.stop().catch(() => undefined)
        throw new RunCancelled()
      }
      s.run = run
      s.runProvider = provider
      s.runAccount = accountId
      return run
    } catch (error) {
      // `stop` has put the chat at rest already: no error to show.
      if (error instanceof RunCancelled) throw error
      const message = error instanceof Error ? error.message : String(error)
      this.releaseQueued(s)
      // With the context ring and the note where else the chat is open (often why it didn't start).
      this.setRuntime(s, this.atRest(s, { status: 'error', error: message }))
      this.emit('ended', meta.id, message)
      throw error
    }
  }

  async interrupt(id: string): Promise<void> {
    this.cancelCalls(id)
    const s = this.get(id)
    // Still starting, or the prompt on its way: no turn to stop yet, so the prompt mustn't go at all.
    if (!s.run && (s.starting || s.sending)) {
      const told = this.inWork(s)
      await this.stop(id)
      if (!told) this.emit('ended', id, null)
      return
    }
    await s.run?.interrupt()
  }

  /** The setting changed: running CLIs that guess the next prompt start or stop doing so at once. */
  setPromptSuggestions(on: boolean): void {
    for (const s of this.sessions.values()) {
      if (s.run?.alive) void s.run.setPromptSuggestions?.(on).catch(() => undefined)
    }
  }

  /** The end of what a shell of the chat wrote, as its CLI still keeps it. */
  async shellOutput(id: string, itemId: string): Promise<ShellOutput> {
    const { run, taskId } = this.shellOf(id, itemId)
    if (!run?.shellOutput) throw new Error('Die Ausgabe ist nicht mehr abrufbar: Die CLI dieses Chats läuft nicht mehr.')
    return run.shellOutput(taskId)
  }

  async stopShell(id: string, itemId: string): Promise<void> {
    if (this.userShells.has(itemId)) return this.userShells.stop(itemId)
    const { run, taskId } = this.shellOf(id, itemId)
    if (!run?.stopShell) throw new Error('Die Shell lässt sich nicht beenden: Die CLI dieses Chats läuft nicht mehr.')
    await run.stopShell(taskId)
  }

  /**
   * Runs a command the user typed after `!`, in the chat's folder with the shell of the settings. Nexa
   * runs it, not the CLI: the chat keeps it with its secrets masked, and the next prompt hands it on;
   * once it ended, the chat goes on with it by itself (`continueAfterShell`).
   */
  async runShell(id: string, command: string): Promise<void> {
    const s = await this.loaded(id)
    const meta = s.meta
    const project = this.projects.get(meta.projectId)
    if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
    const typed = command.trim()
    if (!typed) return
    const shown = redactSecrets(typed)
    const item: ToolItem = {
      kind: 'tool',
      id: randomUUID(),
      ts: Date.now(),
      provider: meta.provider,
      parentId: null,
      tool: 'bash',
      name: USER_SHELL_TOOL,
      title: 'Shell',
      detail: shown.text,
      input: { command: shown.text },
      status: 'running',
      byUser: true,
      startedAt: Date.now(),
    }
    meta.updatedAt = Date.now()
    this.saveSoon()
    let launch: ShellLaunch
    try {
      // In a WSL folder the distribution's login shell, there.
      const wsl = wslLocation(this.cwdOf(meta, project))
      launch = wsl ? wslShellLaunch(await wslDistro(wsl.distro), wsl.path, typed) : shellLaunch(this.settings().chat.shell, typed)
    } catch (error) {
      this.put(s, { ...item, status: 'error', output: error instanceof Error ? error.message : String(error), endedAt: Date.now() })
      return
    }
    item.title = launch.name
    this.put(s, item)

    // What the chat shows of the output: its end, secrets masked. Live only on screen; on disk once it ended.
    const view = (raw: string) => {
      const text = plainOutput(raw)
      if (text.length <= MAX_USER_SHELL_OUTPUT) return redactSecrets(text).text
      // Cut at a line's start: half a key at the cut wouldn't look like one any more.
      const from = text.length - MAX_USER_SHELL_OUTPUT
      return redactSecrets(`…\n${text.slice(text.indexOf('\n', from) + 1 || from)}`).text
    }
    let last = ''
    this.userShells.run(id, item.id, launch, this.cwdOf(meta, project), {
      output: (raw) => {
        last = raw
        const at = s.index.get(item.id)
        const current = at === undefined ? undefined : s.items?.[at]
        if (current?.kind !== 'tool' || current.status !== 'running' || this.sessions.get(id) !== s) return
        const live: ToolItem = { ...current, output: view(raw) }
        s.items![at!] = live
        this.emit('event', { type: 'item', sessionId: id, item: live })
      },
      exit: ({ code, stopped, error }) => {
        if (this.sessions.get(id) !== s) return
        this.put(s, {
          ...item,
          status: stopped ? 'denied' : code === 0 && !error ? 'done' : 'error',
          output: view(error ? [last.trimEnd(), error].filter(Boolean).join('\n') : last),
          exitCode: stopped ? undefined : code,
          endedAt: Date.now(),
        })
        // One the user stopped they didn't want to see through.
        if (!stopped) this.continueAfterShell(s)
      },
    })
  }

  /**
   * Once the user's `!` commands ended, the chat goes on with them (`chat.shellContinues`), as if they
   * had said they ran them: often the agent asked for them. Only in a conversation at rest with an
   * answer to go on from, once no other of its commands runs; else they go with the next prompt.
   */
  private continueAfterShell(s: SessionState): void {
    const id = s.meta.id
    if (!this.settings().chat.shellContinues || !s.items || this.userShells.runsFor(id)) return
    // Waiting for a limit's reset: a prompt now would end that wait.
    if (this.atWork(s) || s.runtime.resume) return
    const from = s.meta.contextFrom ?? 0
    if (!s.items.slice(from).some((i) => i.kind === 'assistant' && !i.parentId)) return
    const since = Math.max(from, s.items.findLastIndex((i) => i.kind === 'user') + 1)
    const last = s.items.slice(since).findLast((i): i is ToolItem => i.kind === 'tool' && !!i.byUser)
    if (!last) return
    void this.send(id, { text: `Weiter nach „${firstLine(last.detail ?? '', 60)}“` }, undefined, true).catch((error) =>
      this.notice(id, 'Nach dem Befehl nicht weitergemacht', error instanceof Error ? error.message : String(error), 'warning'),
    )
  }

  /**
   * The MCP servers of the chat's CLI, each on or off for its project: from the running CLI, else from
   * one asked for the folder.
   */
  async mcpServers(id: string): Promise<McpServerInfo[]> {
    const { provider, accountId, cwd, live, project } = this.cliTarget(id)
    const list = (live?.mcpServers ? await live.mcpServers().catch(() => null) : null) ?? (await this.providers.mcpServers(provider, accountId, cwd))
    const off = new Set(project.mcpOff?.[provider] ?? [])
    // A CLI that keeps the switch itself says whether a server is on; Nexa's own doesn't count there.
    return list.map((server) => ({ ...server, enabled: server.enabled ?? !off.has(server.name) }))
  }

  /**
   * Switches an MCP server on or off for the chat's project: its chats that run take it at once where
   * the CLI can (Claude Code), the others with their next prompt (Codex starts the thread anew). A CLI
   * that keeps the switch itself (Antigravity CLI) gets it in its file; its chats with the account then
   * start anew.
   */
  async setMcpEnabled(id: string, name: string, enabled: boolean): Promise<void> {
    const s = this.get(id)
    const provider = s.meta.provider
    if (this.providers.switchesMcpItself(provider)) {
      const { accountId, cwd } = this.cliTarget(id)
      await this.providers.setMcpEnabled(provider, accountId, cwd, name, enabled)
      for (const other of this.sessions.values()) {
        if (other.runProvider !== provider || other.runAccount !== accountId || !other.run?.alive) continue
        await this.restartForChange(other)
      }
      return
    }
    const projectId = s.meta.projectId
    await this.projects.setMcpEnabled(projectId, provider, name, enabled)
    for (const other of this.sessions.values()) {
      const run = other.run
      if (other.meta.projectId !== projectId || other.runProvider !== provider || !run?.alive) continue
      if (await run.setMcpEnabled?.(name, enabled).catch(() => false)) continue
      await this.restartForChange(other)
    }
  }

  /** The CLI, account and folder a chat's connectors and plugins belong to, with its run if that is the CLI's. */
  private cliTarget(id: string): { provider: ProviderId; accountId: string; cwd: string; live: AgentRun | null; project: Project } {
    const s = this.get(id)
    const meta = s.meta
    const project = this.projects.get(meta.projectId)
    if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
    const provider = meta.provider
    return {
      provider,
      accountId: this.accountFor(meta, provider),
      cwd: this.cwdOf(meta, project),
      live: s.run?.alive && s.runProvider === provider ? s.run : null,
      project,
    }
  }

  /** Connects an MCP server anew: in the chat's running CLI, else the next look at the servers starts it anew. */
  async reconnectMcp(id: string, name: string): Promise<void> {
    const { provider, accountId, cwd, live } = this.cliTarget(id)
    if (live?.reconnectMcp) await live.reconnectMcp(name)
    else await this.providers.reconnectMcp(provider, accountId, cwd, name)
  }

  /** Starts an MCP server's sign-in, in the chat's running CLI if there is one; null when it needs none. */
  async authenticateMcp(id: string, name: string): Promise<McpAuthStart | null> {
    const { provider, accountId, cwd, live } = this.cliTarget(id)
    if (live?.authenticateMcp) return live.authenticateMcp(name)
    return this.providers.authenticateMcp(provider, accountId, cwd, name)
  }

  /** A tool item's page (MCP Apps) and the chat's CLI, which reaches the page's server. */
  private async appTarget(id: string, itemId: string): Promise<ReturnType<SessionService['cliTarget']> & { app: McpAppRef }> {
    const s = await this.loaded(id)
    const item = s.items.find((i) => i.id === itemId)
    if (item?.kind !== 'tool' || !item.app) throw new Error('Dieses Werkzeug hat keine Oberfläche.')
    // After a switch to another CLI the server is that CLI's no longer.
    if (item.provider !== s.meta.provider) throw new Error('Die Oberfläche gehört zu einer anderen CLI als der, mit der der Chat jetzt läuft.')
    return { ...this.cliTarget(id), app: item.app }
  }

  /**
   * What a page (MCP Apps) wants the agent to know (`ui/update-model-context`, as text): it goes with
   * the chat's next prompt, replacing what the page said before; null takes it back. Kept until then
   * only, not over a restart.
   */
  async setMcpAppContext(id: string, itemId: string, text: string | null): Promise<void> {
    const s = await this.loaded(id)
    const item = s.items.find((i) => i.id === itemId)
    if (item?.kind !== 'tool' || !item.app) throw new Error('Dieses Werkzeug hat keine Oberfläche.')
    if (text) (s.appContexts ??= new Map()).set(itemId, { tool: item.app.tool, text })
    else s.appContexts?.delete(itemId)
  }

  /** What the tool of a page (MCP Apps) returned, as the page gets it; null while it runs or without. */
  async mcpAppResult(id: string, itemId: string): Promise<McpAppToolResult | null> {
    const s = await this.loaded(id)
    const item = s.items.find((i) => i.id === itemId)
    return item?.kind === 'tool' && item.app ? (item.appResult ?? null) : null
  }

  /** A resource of a page's server (the page itself without `uri`): from the running CLI, else from one started for it. */
  async readMcpAppResource(id: string, itemId: string, uri?: string): Promise<unknown> {
    const { provider, accountId, cwd, live, app } = await this.appTarget(id, itemId)
    const target = uri ?? app.resourceUri
    if (live?.readMcpResource) return live.readMcpResource(app.server, target)
    return this.providers.readMcpResource(provider, accountId, cwd, app.server, target)
  }

  /**
   * A tool a page calls: only one of the page's own server that the server offers to pages
   * (`visibility` with `app`), as the spec asks of hosts.
   */
  async callMcpAppTool(id: string, itemId: string, tool: string, args: Record<string, unknown>): Promise<McpAppToolResult> {
    const { provider, accountId, cwd, live, app } = await this.appTarget(id, itemId)
    const ui = live?.mcpToolUi ? await live.mcpToolUi(app.server, tool) : await this.providers.mcpToolUi(provider, accountId, cwd, app.server, tool)
    if (!ui) throw new Error(`Das Werkzeug „${tool}“ gibt es auf dem Server nicht.`)
    if (!ui.visibility.includes('app')) throw new Error(`Das Werkzeug „${tool}“ ist nicht für die Oberfläche freigegeben.`)
    if (live?.callMcpTool) return live.callMcpTool(app.server, tool, args)
    return this.providers.callMcpTool(provider, accountId, cwd, app.server, tool, args)
  }

  /** Whose settings „Konnektoren verwalten“ opens for a chat: its CLI and account, for its folder. */
  configTarget(id: string): CliConfigTarget {
    const { provider, accountId, cwd } = this.cliTarget(id)
    return { provider, accountId, scope: 'user', folder: cwd }
  }

  /** The plugins the chat's CLI has installed for its folder, each on or off. */
  async plugins(id: string): Promise<PluginInfo[]> {
    const { provider, accountId, cwd } = this.cliTarget(id)
    return this.providers.plugins(provider, accountId, cwd)
  }

  /**
   * Switches a plugin in the settings of the chat's CLI. Its running chats with the same account load
   * the plugins anew where the CLI can (Claude Code), the others with their next prompt.
   */
  async setPluginEnabled(id: string, pluginId: string, enabled: boolean): Promise<void> {
    const { provider, accountId, cwd } = this.cliTarget(id)
    await this.providers.setPluginEnabled(provider, accountId, cwd, pluginId, enabled)
    for (const other of this.sessions.values()) {
      const run = other.run
      if (other.runProvider !== provider || other.runAccount !== accountId || !run?.alive) continue
      if (await run.reloadPlugins?.().catch(() => false)) continue
      await this.restartForChange(other)
    }
  }

  /** A change the CLI takes only at its start: it ends now, or after the turn that runs; the next prompt resumes it. */
  private async restartForChange(s: SessionState): Promise<void> {
    const status = s.runtime.status
    if (status === 'running' || status === 'waiting' || status === 'starting' || s.sending) s.restartAfterTurn = true
    else await this.stop(s.meta.id)
  }

  /** What fills the chat's context, by kind, as its CLI counts it; null when it can't (not running, Codex). */
  async contextDetail(id: string): Promise<ContextDetail | null> {
    const run = this.get(id).run
    return (await run?.contextDetail?.()) ?? null
  }

  private shellOf(id: string, itemId: string): { run: AgentRun | null; taskId: string } {
    const s = this.get(id)
    const item = s.items?.[s.index.get(itemId) ?? -1]
    if (item?.kind !== 'tool' || !item.shell) throw new Error('Diese Shell gibt es in dem Chat nicht.')
    return { run: s.run, taskId: item.shell.taskId }
  }

  /**
   * A form of chat `id`'s agent for the user (`ask_user` of Nexa's MCP server): shown in the chat like
   * the CLIs' questions, the answer once the user gave it. Null when it went unanswered: the turn
   * stopped, the run ended, or the CLI gave up on the call (`signal`).
   */
  ask(id: string, request: FormRequest, signal?: AbortSignal): Promise<InteractionResponse | null> {
    const s = this.get(id)
    if (signal?.aborted) return Promise.resolve(null)
    const provider = s.runProvider ?? s.meta.provider
    const item: InteractionItem = { kind: 'interaction', id: `ask:${randomUUID()}`, ts: Date.now(), provider, request, state: 'pending' }
    this.put(s, item)
    this.emit('attention', id, { kind: 'input', provider, request, itemId: item.id })
    if (s.runtime.status === 'running') this.setRuntime(s, { ...s.runtime, status: 'waiting' })
    return new Promise((resolve) => {
      const settle = (response: InteractionResponse | null): void => {
        if (!this.asks.delete(item.id)) return
        signal?.removeEventListener('abort', abort)
        this.put(s, { ...item, state: response ? 'answered' : 'cancelled', ...(response ? { response } : {}) })
        // Back to work, unless the CLI waits for an answer of its own as well (`setRuntime` keeps it waiting then).
        if (s.runtime.status === 'waiting') this.setRuntime(s, { ...s.runtime, status: 'running' })
        resolve(response)
      }
      const abort = (): void => settle(null)
      this.asks.set(item.id, { sessionId: id, settle })
      signal?.addEventListener('abort', abort, { once: true })
    })
  }

  /** The forms of chat `id` go unanswered and its other waiting tool calls end: its turn or run ended. */
  private cancelCalls(id: string): void {
    for (const ask of [...this.asks.values()]) if (ask.sessionId === id) ask.settle(null)
    this.callStops.get(id)?.abort()
    this.callStops.delete(id)
  }

  /** Aborts when the turn of chat `id` is stopped or its CLI ends; a chat that isn't there has none to wait for. */
  callSignal(id: string): AbortSignal {
    if (!this.sessions.has(id)) return AbortSignal.abort()
    let stop = this.callStops.get(id)
    if (!stop) {
      stop = new AbortController()
      this.callStops.set(id, stop)
    }
    return stop.signal
  }

  async respond(id: string, itemId: string, response: InteractionResponse): Promise<void> {
    const ask = this.asks.get(itemId)
    if (ask?.sessionId === id) return ask.settle(response)
    const s = this.get(id)
    if (!s.run) throw new Error('Der Chat läuft nicht mehr, die Frage ist verfallen.')
    await s.run.respond(itemId, response)
  }

  async update(id: string, patch: SessionUpdateInput): Promise<SessionMeta> {
    const s = this.get(id)
    const meta = s.meta
    const newDirs = Array.isArray(patch.dirs) ? [...new Set(patch.dirs.filter((d) => typeof d === 'string' && d.trim()).map((d) => resolve(d)))] : []
    // A folder typed after `/add-dir` may not be there, and the CLI wouldn't start with it: checked
    // before anything changes.
    for (const dir of newDirs) {
      if (meta.dirs?.includes(dir)) continue
      const info = await stat(dir).catch(() => null)
      if (!info?.isDirectory()) throw new Error(`Den Ordner „${dir}“ gibt es nicht.`)
    }
    if (patch.title !== undefined && patch.title.trim()) {
      meta.title = patch.title.trim()
      meta.titleSource = 'user'
    }
    if (typeof patch.team === 'boolean') {
      if (patch.team) meta.team = true
      else if (meta.team) {
        delete meta.team
        // After a restart nobody knows any more that the CLI was told; it still does.
        s.teamTold ??= { provider: meta.provider, on: true }
      }
    }
    if (patch.pinned !== undefined) meta.pinned = patch.pinned
    if (patch.archived !== undefined) meta.archived = patch.archived
    if (Array.isArray(patch.tags)) {
      const tags = cleanTags(patch.tags)
      if (tags.length) meta.tags = tags
      else delete meta.tags
    }
    if (Array.isArray(patch.bookmarks)) {
      const bookmarks = cleanBookmarks(patch.bookmarks)
      if (bookmarks.length) meta.bookmarks = bookmarks
      else delete meta.bookmarks
    }
    if (Array.isArray(patch.dirs)) {
      const dirs = newDirs
      if (dirs.join('\n') !== (meta.dirs ?? []).join('\n')) {
        if (dirs.length) meta.dirs = dirs
        else delete meta.dirs
        // The CLIs take their folders at the start: the next prompt resumes with them.
        if (s.run) await this.restartForChange(s)
      }
    }
    if (patch.account !== undefined && this.accounts.has(patch.account)) {
      const account = this.accounts.get(patch.account)
      if (meta.accounts?.[account.provider] !== account.id) {
        meta.accounts = { ...meta.accounts, [account.provider]: account.id }
        // The next prompt resumes the conversation with the new account (see useAccount); a turn that
        // runs finishes with the old one instead of being cut off.
        if (s.run && s.runProvider === account.provider) await this.restartForChange(s)
      }
    }
    if (patch.provider !== undefined && patch.provider !== meta.provider) {
      this.requireEnabled(patch.provider)
      meta.provider = patch.provider
      const settings = this.settings()
      meta.model = patch.model ?? settings[patch.provider].model
      meta.effort = patch.effort ?? settings[patch.provider].effort
      // As any stop: questions of the old CLI end with it, and a turn it cut off isn't taken for one
      // made outside Nexa when the chat comes back to it.
      await this.stop(id)
      // The other CLI counts its own context: none until it has answered.
      delete meta.context
      this.releaseQueued(s)
      this.setRuntime(s, { ...IDLE })
    } else if (patch.model !== undefined || patch.effort !== undefined || typeof patch.ultracode === 'boolean') {
      const effortChanged = patch.effort !== undefined && patch.effort !== meta.effort
      const ultracodeChanged = typeof patch.ultracode === 'boolean' && patch.ultracode !== meta.ultracode
      if (patch.model !== undefined) meta.model = patch.model
      if (patch.effort !== undefined) meta.effort = patch.effort
      if (typeof patch.ultracode === 'boolean') meta.ultracode = patch.ultracode
      if (s.run && s.runProvider === 'claude' && (effortChanged || ultracodeChanged)) {
        // Claude Code takes the effort and Ultracode only at its start; the next prompt resumes with the
        // new ones. A turn that runs finishes first.
        await this.restartForChange(s)
      } else {
        await s.run?.setModel(meta.model || undefined, meta.effort || undefined).catch(() => undefined)
      }
    }
    if (patch.permissionMode !== undefined && patch.permissionMode !== meta.permissionMode) {
      const crossesFull = (meta.permissionMode === 'full') !== (patch.permissionMode === 'full')
      meta.permissionMode = patch.permissionMode
      await s.run?.setPermissionMode(patch.permissionMode).catch(() => undefined)
      // Antigravity CLI skips its permissions only by a flag at its start: the next prompt starts it anew.
      if (s.run && s.runProvider === 'antigravity' && crossesFull) await this.restartForChange(s)
    }
    this.saveSoon()
    return meta
  }

  /**
   * The chats of an account that goes (merged into another with the same login) go on with `to`. Their
   * conversations stay where they were saved; the next prompt copies them over (see useAccount), and a
   * run that works now finishes its turn with the old folder.
   */
  reassignAccount(provider: ProviderId, from: string, to: string): number {
    let moved = 0
    for (const s of this.sessions.values()) {
      const meta = s.meta
      if ((meta.accounts?.[provider] ?? meta.cli[provider]?.accountId) !== from) continue
      meta.accounts = { ...meta.accounts, [provider]: to }
      moved++
    }
    if (moved) this.saveSoon()
    return moved
  }

  /**
   * The CLI and account of a chat that stopped at its account's limit, while nothing happened since:
   * no prompt after the turn, no other CLI chosen, no run at work. Null otherwise.
   */
  async limitState(id: string): Promise<{ provider: ProviderId; accountId: string } | null> {
    const s = await this.loaded(id)
    const status = s.runtime.status
    if (status === 'running' || status === 'waiting' || status === 'starting' || s.starting) return null
    const last = s.items.findLast((i) => i.kind === 'user' || i.kind === 'turn')
    if (last?.kind !== 'turn' || !last.limit || last.provider !== s.meta.provider) return null
    return { provider: last.provider, accountId: this.accountFor(s.meta, last.provider) }
  }

  /** Shows when a chat at its limit goes on by itself (main/services/auto-switch.ts); null: it doesn't. */
  setResume(id: string, resume: SessionResume | null): void {
    const s = this.sessions.get(id)
    if (!s) return
    const { resume: before, ...runtime } = s.runtime
    if (JSON.stringify(before ?? null) === JSON.stringify(resume)) return
    this.setRuntime(s, resume ? { ...runtime, resume } : runtime)
  }

  /** A note in the chat from Nexa itself, e.g. why it couldn't go on after a limit. */
  notice(id: string, text: string, detail?: string, level: 'info' | 'warning' = 'info'): void {
    const s = this.sessions.get(id)
    if (!s?.items) return
    this.put(s, { kind: 'notice', id: randomUUID(), ts: Date.now(), provider: s.meta.provider, level, text, ...(detail ? { detail } : {}) })
  }

  /**
   * What „Neu laden“ does, for the chat's own agent (`nexa_reload`): once its turn is over, its CLI
   * starts anew on the same conversation with the settings and tools of now, and goes on with `prompt`.
   * A turn the user stopped still restarts it, as the agent was told, but doesn't go on by itself.
   */
  reloadAfterTurn(id: string, prompt: string | null): void {
    this.afterTurn(
      id,
      'Neu laden',
      async () => {
        this.notice(id, 'Neu geladen', 'Werkzeuge und Einstellungen von jetzt gelten.')
        await this.send(id, { text: prompt?.trim() || this.settings().chat.continuePrompt.trim() || DEFAULT_CONTINUE_PROMPT })
      },
      async () => this.notice(id, 'Neu geladen', 'Werkzeuge und Einstellungen von jetzt gelten ab deinem nächsten Prompt; der Turn wurde angehalten.'),
    )
  }

  /**
   * Starts the chat's CLI anew on the same conversation (a turn that runs is cut off), so it takes up
   * what a CLI reads only at its start: Nexa's tools and their switches, the prompts of the project.
   */
  async restart(id: string): Promise<void> {
    const s = await this.loaded(id)
    const meta = s.meta
    const project = this.projects.get(meta.projectId)
    if (!project) throw new Error('Das Projekt des Chats gibt es nicht mehr.')
    const provider = meta.provider
    this.requireEnabled(provider)
    if (!this.providers.isReady(provider)) throw new Error(`${PROVIDERS[provider].name} ist nicht installiert.`)
    // Started anew now: one more after the turn would end the new one.
    s.restartAfterTurn = false
    await this.stop(id)
    const accountId = await this.useAccount(s, provider, this.cwdOf(meta, project))
    await this.ensureRun(s, accountId)
  }

  async stop(id: string): Promise<void> {
    const s = this.get(id)
    const cut = this.inWork(s)
    this.cancelCalls(id)
    const run = s.run
    if (run && s.runProvider) this.markOwn(s, s.runProvider)
    s.run = null
    s.runProvider = null
    s.runAccount = null
    s.generation++
    await run?.stop().catch(() => undefined)
    if (run) this.settleItems(s)
    // A CLI still starting ends itself once it is up (`startRun`): it would write to the conversation.
    if (s.starting) await s.starting.catch(() => undefined)
    this.releaseQueued(s)
    this.setRuntime(s, this.atRest(s))
    this.turnCutOff(id)
    if (cut) this.emit('ended', id, null)
  }

  /**
   * The chat's run ended (stopped, crashed): what it left unfinished stays as far as it got instead of
   * „streaming“ or running for good, and text cut off mid-answer is saved (`put` keeps no streaming
   * item). `turnOnly`: a turn cut off while the CLI stays, whose agents and shells in the background
   * go on; only its text ends.
   */
  private settleItems(s: SessionState, turnOnly = false): void {
    if (!s.items) return
    const now = Date.now()
    for (const item of [...s.items]) {
      if (item.kind === 'assistant' || item.kind === 'thinking') {
        if (item.streaming && !(turnOnly && item.parentId)) this.put(s, { ...item, streaming: false })
      } else if (turnOnly) {
        continue
      } else if (item.kind === 'tool' && !item.byUser) {
        const cut = item.status === 'running' || item.status === 'pending'
        const shell = item.shell?.status === 'running'
        if (!cut && !shell) continue
        // As a turn the user interrupted shows it (the CLIs and a transcript loaded after a crash do the same).
        this.put(s, {
          ...item,
          ...(cut ? { status: 'denied' as const, endedAt: item.endedAt ?? now } : {}),
          ...(shell ? { shell: { ...item.shell!, status: 'stopped' as const, endedAt: now } } : {}),
        })
      } else if (item.kind === 'agent' && item.status === 'running') {
        this.put(s, { ...item, status: 'stopped', endedAt: item.endedAt ?? now, activity: undefined })
      } else if (item.kind === 'interaction' && item.state === 'pending') {
        // Nobody would hear the answer: the CLI that asked is gone.
        this.put(s, { ...item, state: 'cancelled' })
      }
    }
  }

  /**
   * The chat's CLI ended without its turn's end (stopped, crashed, the chat deleted): the work for after
   * that turn goes as for a turn the user stopped, and a pause the chat holds ends, instead of waiting
   * for a turn that won't come.
   */
  private turnCutOff(id: string): void {
    if (this.turningOver.has(id) || !(this.afterTurnTasks.has(id) || this.paused?.by === id)) return
    setTimeout(() => void this.turnOver(id, true), 0)
  }

  /**
   * A run lets go of its conversation: what the CLI wrote to it so far is Nexa's own, not from outside.
   * Claude Code's counts from the end of the last turn, so only a turn cut off matters; Codex's thread
   * was Nexa's alone while the run held it (codex-presence.ts), up to now, and not at all when it
   * never got hold of it.
   */
  private markOwn(s: SessionState, provider: ProviderId): void {
    const link = s.meta.cli[provider]
    const status = s.runtime.status
    const held = provider === 'codex' ? s.runtime.connected : status === 'running' || status === 'waiting' || status === 'starting'
    if (link && held) link.synced = Date.now()
  }

  /**
   * Deletes chats: their history in Nexa, and (setting `chat.deleteCliConversations`) their CLIs'
   * conversations into the recycle bin, in every account with a copy. A conversation stays that
   * another chat still goes on with (a fork that hasn't run yet), or that a CLI outside Nexa has open.
   * Their worktrees go too, as far as nothing is lost (`removeWorktrees`).
   */
  async remove(ids: readonly string[]): Promise<SessionRemoveResult> {
    const result: SessionRemoveResult = { removed: [], trashed: 0, bytes: 0, openElsewhere: [], failed: 0 }
    const targets = [...new Set(ids)].map((id) => this.sessions.get(id)).filter((s): s is SessionState => !!s)
    const going = new Set(targets.map((s) => s.meta.id))
    const shared = new Set<string>()
    for (const s of this.sessions.values()) {
      if (going.has(s.meta.id)) continue
      for (const provider of PROVIDER_IDS) {
        const link = s.meta.cli[provider]
        if (link) shared.add(`${provider}:${link.sessionId}`)
      }
    }
    const withCli = this.settings().chat.deleteCliConversations
    const lookup = conversationLookup(true)
    const handled = new Set<string>()
    /** Claude Code's project folders that lost a transcript, with the folder the chat worked in. */
    const emptied = new Map<string, string>()
    for (const s of targets) {
      const id = s.meta.id
      // The CLI ends first (stop waits for its process): it would write its conversation again.
      await this.stop(id).catch(() => undefined)
      this.userShells.stopAll(id)
      let files: string[] = []
      if (withCli) {
        const found = await this.conversationFiles(s.meta, lookup, shared)
        if (found.openElsewhere) result.openElsewhere.push(id)
        files = found.files
      }
      if (s.mcpToken) this.mcp.revoke(s.mcpToken)
      this.sessions.delete(id)
      await this.store.remove(id)
      await this.checkpoints?.forget(id).catch((error) => console.warn('[checkpoints] not removed', error))
      result.removed.push(id)
      for (const file of files) {
        // Two chats of one conversation (a fork that ran on with it) name the same files.
        if (handled.has(file)) continue
        handled.add(file)
        const size = await diskSize(file)
        try {
          await this.trash(file)
          result.trashed++
          result.bytes += size
          const project = this.projects.get(s.meta.projectId)
          if (file.endsWith('.jsonl') && basename(dirname(dirname(file))) === 'projects' && project) emptied.set(dirname(file), this.cwdOf(s.meta, project))
        } catch (error) {
          result.failed++
          result.error ??= error instanceof Error ? error.message : String(error)
        }
      }
    }
    // Their helpers are chats of their own from now on.
    for (const { meta } of this.sessions.values()) if (meta.helper && going.has(meta.helper.of)) delete meta.helper
    await this.tidyClaudeFolders(emptied, result)
    await this.removeWorktrees(targets.map((s) => s.meta), result)
    if (result.removed.length > 0) this.saveSoon()
    return result
  }

  /**
   * Claude Code's project folders the deleted chats' transcripts leave behind: one with nothing left
   * goes; one with only its memory goes to the recycle bin as well once its folder is gone, else it
   * stays for the chats to come there (`memoryKept`). One with other sessions stays as it is.
   */
  private async tidyClaudeFolders(emptied: ReadonlyMap<string, string>, result: SessionRemoveResult): Promise<void> {
    for (const [dir, cwd] of emptied) {
      const entries = await readdir(dir).catch(() => null)
      if (!entries || entries.some((name) => name !== 'memory')) continue
      const memory = entries.length ? await readdir(join(dir, 'memory')).catch(() => [] as string[]) : []
      try {
        if (!memory.length) {
          await rm(dir, { recursive: true, force: true })
          continue
        }
        const folderThere = await stat(cwd).then(
          (st) => st.isDirectory(),
          () => false,
        )
        if (folderThere) {
          ;(result.memoryKept ??= []).push(cwd)
          continue
        }
        const size = await diskSize(dir)
        await this.trash(dir)
        result.trashed++
        result.bytes += size
      } catch (error) {
        result.failed++
        result.error ??= error instanceof Error ? error.message : String(error)
      }
    }
  }

  /**
   * The worktrees of deleted chats (`SessionMeta.worktree`) go with their branches, as when a session of
   * `claude --worktree` ends: not while another chat works in one (also as a folder added to it), nor
   * when work in it would be lost; those are named in `worktreesKept`.
   */
  private async removeWorktrees(gone: readonly SessionMeta[], result: SessionRemoveResult): Promise<void> {
    const seen = new Set<string>()
    for (const { worktree } of gone) {
      if (!worktree || !this.git || seen.has(folderKey(worktree.path))) continue
      seen.add(folderKey(worktree.path))
      if (this.inUse(worktree.path)) continue
      const reason = await this.git.removeWorktree(worktree.path, worktree.branch).catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
      if (reason) (result.worktreesKept ??= []).push({ path: worktree.path, reason })
    }
  }

  /** Whether a chat works in the folder or in one in it, also as a folder added to it. */
  private inUse(folder: string): boolean {
    for (const s of this.sessions.values()) {
      const own = s.meta.cwd ?? this.projects.get(s.meta.projectId)?.path
      if ([own, ...(s.meta.dirs ?? [])].some((dir) => dir && inFolder(dir, folder))) return true
    }
    return false
  }

  /** What each chat takes on disk: its history in Nexa and what deleting it takes along of its CLIs. */
  async storage(): Promise<SessionStorage[]> {
    const withCli = this.settings().chat.deleteCliConversations
    const lookup = conversationLookup(false)
    const result: SessionStorage[] = []
    await pool([...this.sessions.values()], 8, async (s) => {
      let bytes = await this.store.size(s.meta.id)
      if (withCli) {
        const { files } = await this.conversationFiles(s.meta, lookup, new Set())
        for (const file of files) bytes += await diskSize(file)
      }
      result.push({ id: s.meta.id, bytes })
    })
    return result
  }

  /**
   * The files of a chat's CLI conversations, in the config folder of every account of the CLI (and the
   * one it was saved in). Not those of a fork that hasn't run yet (they are the other chat's), nor
   * those another chat goes on with (`shared`, `<provider>:<id>`), nor those of a conversation open
   * outside Nexa (`openElsewhere`; it would write them again).
   */
  private async conversationFiles(
    meta: SessionMeta,
    lookup: ConversationLookup,
    shared: ReadonlySet<string>,
  ): Promise<{ files: string[]; openElsewhere: boolean }> {
    const cwd = meta.cwd ?? this.projects.get(meta.projectId)?.path ?? ''
    const files: string[] = []
    let openElsewhere = false
    // The conversations from before a `/clear` are the chat's too.
    const links = [meta.cli, ...(meta.earlierCli ?? [])].flatMap((cli) => PROVIDER_IDS.map((provider) => [provider, cli[provider]] as const))
    for (const [provider, link] of links) {
      if (!link || link.fork || shared.has(`${provider}:${link.sessionId}`)) continue
      for (const dir of this.conversationDirs(provider, link)) {
        const found =
          provider === 'antigravity'
            ? await antigravitySessionFiles(dir, link.sessionId)
            : provider === 'codex'
              ? codexThreadFiles(await lookup.codex(dir), link.sessionId)
              : await claudeSessionFiles(dir, link.sessionId, cwd, lookup.search)
        // Antigravity CLI leaves no sign of where else a conversation is open.
        const open = async (): Promise<unknown> =>
          provider === 'antigravity'
            ? null
            : provider === 'codex'
              ? this.providers.openElsewhere('codex', this.codexAccount(meta), link.sessionId, dir)
              : claudeOpenElsewhere(dir, link.sessionId)
        if (found.length > 0 && lookup.search && (await open().catch(() => null))) {
          openElsewhere = true
          continue
        }
        files.push(...found)
      }
    }
    return { files: [...new Set(files)], openElsewhere }
  }

  /** The config folders that may hold a copy of a conversation, each once. */
  private conversationDirs(provider: ProviderId, link: CliLink): string[] {
    const dirs = [link.configDir, ...this.accounts.list().filter((a) => a.provider === provider).map((a) => this.configDirOf(provider, a.id))]
    const seen = new Set<string>()
    return dirs.filter((dir): dir is string => {
      if (!dir) return false
      const key = folderKey(dir)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  /** Turns of all chats per day, from their transcripts (sessions not opened aren't kept in memory). */
  async stats(days: number): Promise<UsageStats> {
    const key = (ms: number) => {
      const d = new Date(ms)
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    start.setDate(start.getDate() - (days - 1))
    const since = start.getTime()
    const byDay = new Map<string, UsageDay>()
    for (let i = 0; i < days; i++) {
      const date = key(since + i * 86_400_000 + 3_600_000)
      byDay.set(date, { date, tokens: {}, costUsd: {}, turns: {} })
    }
    const totals: UsageStats['totals'] = {}
    for (const id of this.turnsCache.keys()) if (!this.sessions.has(id)) this.turnsCache.delete(id)
    for (const s of this.sessions.values()) {
      if (s.meta.updatedAt < since) continue
      for (const item of await this.turnsOf(s)) {
        if (item.ts < since) continue
        const day = byDay.get(key(item.ts))
        if (!day) continue
        const p = item.provider
        const tokens = (item.inputTokens ?? 0) + (item.outputTokens ?? 0)
        day.tokens[p] = (day.tokens[p] ?? 0) + tokens
        day.costUsd[p] = (day.costUsd[p] ?? 0) + (item.costUsd ?? 0)
        day.turns[p] = (day.turns[p] ?? 0) + 1
        const total = (totals[p] ??= { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 })
        total.turns++
        total.inputTokens += item.inputTokens ?? 0
        total.outputTokens += item.outputTokens ?? 0
        total.costUsd += item.costUsd ?? 0
      }
    }
    return { days: [...byDay.values()], totals }
  }

  // ── The usage page (`usage-digest.ts`) ──

  /** The turns of every chat that ended between `from` and `to`, as records with their sources. */
  async usageRecords(query: UsageRecordsQuery): Promise<UsageRecordsResult> {
    const records: UsageRecord[] = []
    const chats: UsageRecordsResult['chats'] = {}
    const projects: UsageRecordsResult['projects'] = {}
    for (const id of this.digestCache.keys()) if (!this.sessions.has(id)) this.digestCache.delete(id)
    for (const s of this.sessions.values()) {
      if (s.meta.updatedAt < query.from || s.meta.createdAt > query.to) continue
      const own = (await this.digestOf(s)).filter((r) => r.ts >= query.from && r.ts <= query.to)
      if (!own.length) continue
      records.push(...own)
      chats[s.meta.id] = { title: s.meta.title, projectId: s.meta.projectId }
      const project = this.projects.get(s.meta.projectId)
      if (project) projects[project.id] = { name: project.name }
    }
    records.sort((a, b) => a.ts - b.ts)
    return { records, chats, projects, at: Date.now() }
  }

  /** The single items (calls, messages) behind a source, the largest first. */
  async usageSourceItems(query: UsageSourceItemsQuery): Promise<UsageSourceItem[]> {
    const { filter } = query
    const has = <T>(list: readonly T[] | undefined, value: T | undefined) => !list?.length || (value !== undefined && list.includes(value))
    const found: UsageSourceItem[] = []
    for (const s of this.sessions.values()) {
      if (s.meta.updatedAt < query.from || s.meta.createdAt > query.to) continue
      if (!has(filter.chats, s.meta.id) || !has(filter.projects, s.meta.projectId)) continue
      const items = s.items ?? (await this.store.load(s.meta.id, { compact: false }))
      const { items: own } = digestChat(items, this.digestChatOf(s), {
        prefix: sourceKey(query.path),
        from: query.from,
        to: query.to,
        accept: (r) => has(filter.providers, r.provider) && has(filter.accounts, r.accountId) && has(filter.models, r.model ?? ''),
      })
      found.push(...(own ?? []))
    }
    return found.sort((a, b) => b.tokens - a.tokens).slice(0, Math.max(1, Math.min(500, query.limit ?? 100)))
  }

  /** What a chat's context holds now by source; null for a chat no CLI ran yet. */
  async usageContext(id: string): Promise<UsageContext | null> {
    const s = await this.loaded(id)
    const provider = s.runProvider ?? s.meta.provider
    let counted: CountedContext | null = null
    const live = s.run?.alive ? await s.run.contextDetail?.().catch(() => null) : null
    if (live) {
      const ofKind = (kind: string) => live.parts.filter((p) => p.kind === kind).reduce((sum, p) => sum + p.tokens, 0)
      counted = { used: live.used, window: live.window, source: 'live', at: live.at, context: turnContextOf(live), buffer: ofKind('buffer'), free: ofKind('free'), compactAt: live.compactAt }
    } else {
      const turn = s.items.findLast((i): i is TurnItem => i.kind === 'turn' && !i.parentId && !!i.context)
      const runtime = s.runtime.context
      if (turn?.context && (!runtime || turn.context.parts)) counted = { used: turn.context.used, window: turn.context.window, source: 'turn', at: turn.ts, context: turn.context }
      else if (runtime) counted = { used: runtime.used, window: runtime.window, source: 'estimate', at: Date.now() }
    }
    if (!counted) return null
    return contextOfChat(s.items, this.digestChatOf(s), counted, provider)
  }

  private digestChatOf(s: SessionState): DigestChat {
    const project = this.projects.get(s.meta.projectId)
    return {
      sessionId: s.meta.id,
      projectId: s.meta.projectId,
      cwd: project ? this.cwdOf(s.meta, project) : undefined,
      model: s.meta.model || undefined,
      accountOf: (provider) => this.accountFor(s.meta, provider),
    }
  }

  /** A chat's records: an open one's as it is now, a saved one's read once until it changes. */
  private async digestOf(s: SessionState): Promise<UsageRecord[]> {
    const cached = this.digestCache.get(s.meta.id)
    const length = s.items?.length ?? -1
    if (cached && cached.updatedAt === s.meta.updatedAt && cached.length === length) return cached.records
    const items = s.items ?? (await this.store.load(s.meta.id, { compact: false }))
    const { records } = digestChat(items, this.digestChatOf(s))
    this.digestCache.set(s.meta.id, { updatedAt: s.meta.updatedAt, length, records })
    return records
  }

  /** A chat's turns: an open one's as they are now, a saved one's read once until it changes. */
  private async turnsOf(s: SessionState): Promise<TurnItem[]> {
    const isTurn = (item: ChatItem): item is TurnItem => item.kind === 'turn'
    if (s.items) return s.items.filter(isTurn)
    const cached = this.turnsCache.get(s.meta.id)
    if (cached?.updatedAt === s.meta.updatedAt) return cached.turns
    // No rewrite of the file: the session may load and write to it meanwhile.
    const turns = (await this.store.load(s.meta.id, { compact: false })).filter(isTurn)
    this.turnsCache.set(s.meta.id, { updatedAt: s.meta.updatedAt, turns })
    return turns
  }

  async removeProject(projectId: string): Promise<SessionRemoveResult> {
    return this.remove([...this.sessions.values()].filter((s) => s.meta.projectId === projectId).map((s) => s.meta.id))
  }

  async dispose(): Promise<void> {
    this.userShells.stopAll()
    for (const s of this.sessions.values()) {
      clearTimeout(s.releaseTimer)
      // A CLI still starting ends itself once it is up (`startRun`); else it would outlive the app.
      if (s.starting) s.generation++
    }
    await Promise.all([...this.sessions.values()].map((s) => Promise.all([s.run?.stop().catch(() => undefined), s.starting?.catch(() => undefined)])))
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
      void this.save()
    }
    // What is still being written, the chats' items too: none of it may get lost as the app quits.
    await Promise.all([this.saving, this.store.flush()])
  }

  // ------------------------------------------------------------------------------------------

  // -------------------------------------------------------------------------------------------
  // Checkpoints: what each prompt changed in the chat's folders (main/files/checkpoints.ts)

  /** The folders a chat's agent works in: its own and those added to it. */
  private rootsOf(meta: SessionMeta, cwd: string): string[] {
    return [cwd, ...(meta.dirs ?? [])]
  }

  /**
   * Keeps the chat's folders as they are before a prompt. Waited for at most `CHECKPOINT_WAIT_MS` (the
   * first one of a big folder hashes every file): a prompt is never held up long for it.
   */
  private beginCheckpoint(s: SessionState, promptId: string, cwd: string): Promise<void> | null {
    if (!this.checkpoints || !this.settings().chat.checkpoints) return null
    const taken = this.checkpoints.begin(s.meta.id, promptId, this.rootsOf(s.meta, cwd)).catch((error) => console.warn('[checkpoints] not begun', error))
    return Promise.race([taken, new Promise<void>((resolve) => setTimeout(resolve, CHECKPOINT_WAIT_MS))])
  }

  /** At a turn's end: what its prompt changed, counted below the turn. */
  private async endCheckpoint(s: SessionState, turnId: string, next: string | undefined): Promise<void> {
    if (!this.checkpoints) return
    const summary = await this.checkpoints.end(s.meta.id, next).catch((error) => {
      console.warn('[checkpoints] not ended', error)
      return null
    })
    if (!summary || !this.sessions.has(s.meta.id)) return
    const at = s.index.get(turnId)
    const turn = at === undefined ? undefined : s.items?.[at]
    if (turn?.kind === 'turn') this.put(s, { ...turn, fileChanges: summary })
  }

  /**
   * A picture of the chat's prompts, for the window of another device (Remote Control): only one a
   * prompt of this chat has or had while it waited, so a device that may read the chat can't read other
   * files with it.
   */
  async promptImage(id: string, path: string): Promise<{ type: string; data: string } | null> {
    const s = await this.loaded(id)
    const key = folderKey(path)
    const prompts = [...(s.items ?? []), ...(s.runtime.queued ?? [])]
    const known = s.recalledImages?.has(key) || prompts.some((i) => i.kind === 'user' && i.images?.some((image) => folderKey(image) === key))
    if (!known) return null
    const type = PROMPT_IMAGE_TYPES[extname(path).toLowerCase()]
    const info = type ? await stat(path).catch(() => null) : null
    if (!type || !info?.isFile() || info.size > MAX_PROMPT_IMAGE_BYTES) return null
    return { type, data: (await readFile(path)).toString('base64') }
  }

  /**
   * What each prompt of the chat changed in its folders, and the rewind that can be taken back; `live`
   * with what the running turn changed so far.
   */
  async changes(id: string, live = false): Promise<ChatChanges> {
    this.get(id)
    const disabled = !this.settings().chat.checkpoints
    if (!this.checkpoints) return { prompts: [], undo: null, disabled: true }
    return { ...(await this.checkpoints.changes(id, live)), ...(disabled ? { disabled } : {}) }
  }

  /** One file's change by a prompt, as a patch. */
  async changeDiff(id: string, promptId: string, path: string, full: boolean): Promise<FileDiff> {
    this.get(id)
    if (!this.checkpoints) throw new Error('Checkpoints gibt es hier nicht.')
    return this.checkpoints.diff(id, promptId, path, full)
  }

  /** What rewinding the files to before a prompt would do; not while the chat works. */
  async rewindPreview(id: string, promptId: string): Promise<RewindPreview> {
    const s = await this.loaded(id)
    this.requireAtRest(s, 'zurückspulen')
    if (!this.checkpoints) throw new Error('Checkpoints gibt es hier nicht.')
    // A turn whose end never came (the CLI ended): its checkpoint ends now.
    await this.checkpoints.end(id)
    return this.checkpoints.preview(id, promptId)
  }

  /**
   * Puts the files the agent changed from a prompt on back as they were before it. The conversation
   * stays; the CLI hears of it with the next prompt (`rewindContext`), the chat in a note.
   */
  async rewindFiles(id: string, promptId: string): Promise<RewindResult> {
    const s = await this.loaded(id)
    this.requireAtRest(s, 'zurückspulen')
    if (!this.checkpoints) throw new Error('Checkpoints gibt es hier nicht.')
    await this.checkpoints.end(id)
    const result = await this.checkpoints.rewind(id, promptId)
    const at = s.index.get(promptId)
    const prompt = at === undefined ? undefined : s.items?.[at]
    const title = prompt?.kind === 'user' ? firstLine(prompt.text, 60) || 'Bild' : 'einem Prompt'
    this.put(s, {
      kind: 'notice',
      id: randomUUID(),
      ts: Date.now(),
      provider: s.meta.provider,
      level: result.failed.length ? 'warning' : 'info',
      text: `Dateien auf den Stand vor „${title}“ zurückgespult`,
      detail: rewindDetail(result.files, result.failed.length),
      rewind: { promptId, prompt: title, files: result.rels },
    })
    return { files: result.files, failed: result.failed }
  }

  /** Takes the last rewind of the chat's files back. */
  async rewindUndo(id: string): Promise<RewindResult> {
    const s = await this.loaded(id)
    this.requireAtRest(s, 'zurückspulen')
    if (!this.checkpoints) throw new Error('Checkpoints gibt es hier nicht.')
    const last = s.items?.findLast((i): i is NoticeItem => i.kind === 'notice' && !!i.rewind && !i.rewind.undone)
    const result = await this.checkpoints.undo(id)
    this.put(s, {
      kind: 'notice',
      id: randomUUID(),
      ts: Date.now(),
      provider: s.meta.provider,
      level: result.failed.length ? 'warning' : 'info',
      text: 'Zurückspulen der Dateien zurückgenommen',
      detail: rewindDetail(result.files, result.failed.length),
      rewind: { promptId: last?.rewind?.promptId ?? '', prompt: last?.rewind?.prompt ?? '', files: last?.rewind?.files ?? [], undone: true },
    })
    return result
  }

  private put(s: SessionState, next: ChatItem): void {
    if (!s.items) s.items = []
    const at = s.index.get(next.id)
    const before = at === undefined ? undefined : s.items[at]
    // How long a question waited for the user: the usage page counts it as waiting, not working.
    const item: ChatItem =
      next.kind === 'interaction' && next.state !== 'pending' && !next.endedAt && before?.kind === 'interaction' && before.state === 'pending' ? { ...next, endedAt: Date.now() } : next
    if (at === undefined) {
      s.index.set(item.id, s.items.length)
      s.items.push(item)
    } else {
      s.items[at] = item
    }
    this.emit('event', { type: 'item', sessionId: s.meta.id, item })
    const streaming = (item.kind === 'assistant' || item.kind === 'thinking') && item.streaming
    if (!streaming && !(before && progressOnly(before, item))) this.store.append(s.meta.id, item)
  }

  /** A question of the chat (its CLI's or a form of Nexa's) waits for the user's answer. */
  private asksUser(s: SessionState): boolean {
    return !!s.items?.some((i) => i.kind === 'interaction' && i.state === 'pending')
  }

  /** Counts what of the chat's CLI runs in the background into its runtime, for the sidebar. */
  private countBackground(s: SessionState): void {
    let agents = 0
    let shells = 0
    for (const i of s.items ?? []) {
      if (i.kind === 'agent' && i.background && i.status === 'running') agents++
      else if (i.kind === 'tool' && i.shell?.background && i.shell.status === 'running') shells++
    }
    const before = s.runtime.background
    if ((before?.agents ?? 0) === agents && (before?.shells ?? 0) === shells) return
    const { background: _, ...rest } = s.runtime
    this.setRuntime(s, agents || shells ? { ...rest, background: { agents, shells } } : rest)
  }

  private delta(s: SessionState, itemId: string, field: 'text' | 'output', text: string): void {
    const at = s.index.get(itemId)
    if (at === undefined || !s.items) return
    const item = s.items[at]
    if (field === 'text' && (item.kind === 'assistant' || item.kind === 'thinking')) s.items[at] = { ...item, text: item.text + text }
    else if (field === 'output' && item.kind === 'tool') s.items[at] = { ...item, output: (item.output ?? '') + text }
    else return
    this.emit('event', { type: 'delta', sessionId: s.meta.id, itemId, field, text })
  }

  private setRuntime(s: SessionState, next: SessionRuntime): void {
    const before = s.runtime.status
    // A question still open keeps the chat waiting for the user: the CLIs report „running“ again when a
    // prompt goes into the turn (another chat's message, one sent meanwhile) or a step of it starts, and
    // know nothing of Nexa's own forms (`ask`). Only from „waiting“: else a turn needs no look at the items.
    const runtime = before === 'waiting' && next.status === 'running' && this.asksUser(s) ? { ...next, status: 'waiting' as const } : next
    s.runtime = runtime
    // Saved with the next save of the session (a turn's end at the latest), not on every count.
    if (runtime.context) s.meta.context = runtime.context
    // A turn that ended is unread until a window shows the chat (`seen`); a window showing it says so
    // when this event reaches it, so the time is set first.
    if ((before === 'running' || before === 'waiting') && runtime.status === 'idle') {
      s.meta.finishedAt = Date.now()
      this.saveSoon()
    }
    this.releaseWhenIdle(s)
    this.emit('event', { type: 'runtime', sessionId: s.meta.id, runtime })
  }

  /**
   * A run idle for a while ends; the next prompt resumes the conversation. Codex lets go of its thread
   * after a minute: while one of Nexa's servers has it loaded, Codex refuses it to the TUI and every
   * other program (codex-presence.ts). The other CLIs end after `chat.releaseIdleMinutes`: each held
   * 300–400 MB, and its MCP servers ran along. A shell or agent in the background keeps it.
   */
  private releaseWhenIdle(s: SessionState): void {
    const after = this.releaseAfterMs(s.runProvider)
    const idle = () => !!s.run?.alive && s.runtime.status === 'idle' && !this.atWork(s)
    if (after === null || !idle()) {
      clearTimeout(s.releaseTimer)
      s.releaseTimer = undefined
      return
    }
    if (s.releaseTimer) return
    const run = s.run
    const wait = (ms: number) => {
      s.releaseTimer = setTimeout(() => {
        s.releaseTimer = undefined
        if (s.run !== run || !idle()) return
        // What runs in the background ends with the CLI: looked at again later.
        if (this.busyInBackground(s)) wait(after)
        else void this.stop(s.meta.id).catch(() => undefined)
      }, ms)
      s.releaseTimer.unref?.()
    }
    wait(after)
  }

  /** How long an idle run of the CLI lives on; null: until the chat goes. */
  private releaseAfterMs(provider: ProviderId | null): number | null {
    if (!provider) return null
    if (provider === 'codex') return CODEX_RELEASE_MS
    const minutes = this.settings().chat.releaseIdleMinutes
    return minutes > 0 ? minutes * 60_000 : null
  }

  private saveSoon(): void {
    this.emit('changed', this.list())
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.save()
    }, 400)
  }

  private save(): Promise<void> {
    this.saving = this.saving
      .then(() => writeJsonAtomic(this.file, { version: 1, sessions: [...this.sessions.values()].map((s) => s.meta) }, { guarded: true }))
      .catch((error) => console.error('[sessions] save failed', error))
    return this.saving
  }
}
