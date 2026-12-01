import { readFile } from 'node:fs/promises'
import type { Account } from '@shared/accounts'
import { PROVIDER_IDS, type ProviderId } from '@shared/chat'
import { folderKey } from '@shared/folders'
import type { CliImportGroup, CliImportPreview, CliImportResult, ImportInput, ImportProgress } from '@shared/import-ipc'
import { PROVIDERS } from '@shared/providers'
import { DEFAULT_SECTION_ID } from '@shared/sections'
import type { AppSettings, SessionMeta } from '@shared/types'
import type { AccountService } from '../accounts/account-service'
import { pool } from '../lib/pool'
import { TypedEmitter } from '../lib/typed-emitter'
import type { CliSessionInfo } from '../providers/provider'
import { summarizeClaudeTranscript } from '../providers/claude/claude-transcript'
import type { ProjectService } from '../services/project-service'
import type { ProviderService } from '../services/provider-service'
import type { SessionService } from '../services/session-service'
import { desktopMeta, readDesktopSessions, scratchFolder, type DesktopSession } from './claude-desktop'
import { findTranscript, listTranscripts } from './claude-sessions'
import { importedSessionMeta, isDirectory, planGroups, type CliSession, type PlacedGroup } from './import-plan'

/** The project the sessions in Claude Desktop's own folders (`scratch-workspaces`) come into together. */
const DESKTOP_PROJECT = 'Claude Desktop'

/**
 * Takes over the sessions the CLIs saved in the folders of Nexa's accounts (from the terminal, an IDE,
 * their own apps): each becomes a chat in the project of its folder (one Nexa has, else a new one under
 * „Projekte“) that goes on with the CLI's conversation. Claude Code's are its transcripts, Codex's its
 * app-server lists, Antigravity CLI's its ACP server (`session/list`); the CLIs' files are only read.
 * A transcript Claude Desktop shows keeps its name, archive and settings there (claude-desktop.ts), and
 * those in its own folders come into one project. Read again later, it offers only what is new.
 */
export class CliSessionImport extends TypedEmitter<{ progress: [ImportProgress] }> {
  private last: PlacedGroup<CliSession>[] | null = null

  constructor(
    private readonly projects: ProjectService,
    private readonly sessions: SessionService,
    private readonly accounts: AccountService,
    private readonly providers: ProviderService,
    private readonly settings: () => AppSettings,
    /** Claude Desktop's data folder (`claudeDesktopDir`); null: not looked at. */
    private readonly desktopDir: string | null = null,
  ) {
    super()
  }

  private async desktopSessions(): Promise<Map<string, DesktopSession>> {
    return this.desktopDir ? readDesktopSessions(this.desktopDir).catch(() => new Map()) : new Map()
  }

  /** A Claude Code session with what Claude Desktop knows of it. */
  private withDesktop(session: CliSession, desktop: ReadonlyMap<string, DesktopSession>): CliSession {
    const known = session.provider === 'claude' ? desktop.get(session.id) : undefined
    return known ? { ...session, extra: desktopMeta(known) } : session
  }

  /**
   * The projects the sessions go to (`planGroups`), Claude Desktop's own folders all into one: each of
   * its sessions without a folder of the user's has one of its own, which would be a project each.
   */
  private place(sessions: readonly CliSession[]): PlacedGroup<CliSession>[] {
    const projects = this.projects.list()
    const scratch = this.desktopDir ? scratchFolder(this.desktopDir) : null
    const scratchKey = scratch ? folderKey(scratch) : null
    const groups = planGroups(sessions, [], scratch ? [...projects, { path: scratch }] : projects, isDirectory)
    for (const group of groups) {
      if (folderKey(group.path) !== scratchKey) continue
      const project = projects.find((p) => folderKey(p.path) === scratchKey)
      group.name = project?.name ?? DESKTOP_PROJECT
      if (!project) group.kind = 'folder'
    }
    return groups
  }

  /** The accounts of a CLI in use, one per config folder (two accounts may share one). */
  private accountsOf(provider: ProviderId): { account: Account; configDir: string }[] {
    if (!this.settings()[provider].enabled || !this.providers.isReady(provider)) return []
    const seen = new Set<string>()
    const found: { account: Account; configDir: string }[] = []
    for (const account of this.accounts.list()) {
      if (account.provider !== provider) continue
      const configDir =
        provider === 'claude'
          ? this.accounts.claudePaths(account.id).configDir
          : provider === 'codex'
            ? this.accounts.codexPaths(account.id).configDir
            : this.accounts.antigravityPaths(account.id).dir
      const key = folderKey(configDir)
      if (seen.has(key)) continue
      seen.add(key)
      found.push({ account, configDir })
    }
    return found
  }

  async scan(): Promise<CliImportPreview> {
    const known = this.sessions.knownCliSessions()
    const desktop = await this.desktopSessions()
    const claude = this.accountsOf('claude')
    const codex = this.accountsOf('codex')
    const antigravity = this.accountsOf('antigravity')
    const failed: string[] = []
    const label = (account: Account) => `${PROVIDERS[account.provider].name} (${account.name})`

    // Claude Code: the transcripts in every account's folder.
    const files = (
      await Promise.all(claude.map(({ account, configDir }) => listTranscripts(configDir).then((list) => list.map((file) => ({ ...file, accountId: account.id })))))
    ).flat()
    // A session copied to another account (when the account changed) counts once: where it went on last.
    const newest = new Map<string, (typeof files)[number]>()
    for (const file of files) {
      const seen = newest.get(file.id)
      if (!seen || file.mtimeMs > seen.mtimeMs) newest.set(file.id, file)
    }
    const todo = [...newest.values()].filter((file) => !known.has(file.id))
    let knownCount = newest.size - todo.length
    let skipped = 0
    const found: CliSession[] = []
    const total = todo.length + codex.length + antigravity.length
    let done = 0
    const tick = () => {
      done++
      if (done % 10 === 0 || done === total) this.emit('progress', { done, total })
    }
    this.emit('progress', { done, total })
    await pool(todo, 3, async (file) => {
      const text = await readFile(file.file, 'utf8').catch(() => null)
      const summary = text === null ? null : summarizeClaudeTranscript(text)
      if (summary && summary.messages > 0 && summary.cwd) found.push(this.withDesktop({ provider: 'claude', ...file, summary }, desktop))
      else skipped++
      tick()
    })

    // Codex and Antigravity CLI: the conversations their servers list for every account's folder.
    const threads = new Map<string, CliSession>()
    for (const { account, configDir } of [...codex, ...antigravity]) {
      try {
        for (const thread of (await this.providers.sessions(account.provider, account.id)) ?? []) {
          if (known.has(thread.id)) {
            knownCount++
            continue
          }
          const session = listedSession(account, configDir, thread)
          const seen = threads.get(thread.id)
          if (!seen || session.mtimeMs > seen.mtimeMs) threads.set(thread.id, session)
        }
      } catch (error) {
        failed.push(`${label(account)}: ${error instanceof Error ? error.message : String(error)}`)
      }
      tick()
    }
    found.push(...threads.values())

    const groups = this.place(found).filter((g) => g.sessions > 0)
    this.last = groups
    return {
      groups: groups.map(({ members, ...group }): CliImportGroup => ({
        ...group,
        kind: group.kind === 'project' ? 'project' : 'folder',
        counts: Object.fromEntries(PROVIDER_IDS.map((p) => [p, members.filter((m) => m.provider === p).length])) as Record<ProviderId, number>,
      })),
      known: knownCount,
      skipped,
      desktop: found.filter((session) => session.extra).length,
      failed,
    }
  }

  async run(input: ImportInput): Promise<CliImportResult> {
    const scanned = this.last
    if (!scanned) throw new Error('Erst die Sessions der CLIs lesen.')
    const chosen = new Set(input.groups.map(folderKey))
    const settings = this.settings()
    const projectsBefore = this.projects.list().length
    const metas: Omit<SessionMeta, 'id'>[] = []
    for (const group of scanned) {
      if (!chosen.has(folderKey(group.path)) || !group.exists) continue
      // Its folder is gone meanwhile: the CLI couldn't go on there anyway.
      const project = await this.projects
        .create({ path: group.path, name: group.name, sectionId: DEFAULT_SECTION_ID }, { at: group.updatedAt ?? undefined, collapsed: true, end: true })
        .catch(() => null)
      if (!project) continue
      for (const session of group.members) metas.push(importedSessionMeta(session, project, settings))
    }
    const sessions = this.sessions.adopt(metas)
    this.last = null
    return { projects: this.projects.list().length - projectsBefore, sessions }
  }

  /**
   * One conversation of a CLI by its id (`nx -r <id>`), taken over as `run` takes them, into the project
   * its folder lies in (else one of its own); the chat's id, or null when no account's folder has it.
   */
  async takeOver(id: string): Promise<string | null> {
    const found = (await this.findClaude(id)) ?? (await this.findListed('codex', id)) ?? (await this.findListed('antigravity', id))
    if (!found) return null
    const session = this.withDesktop(found, await this.desktopSessions())
    const [group] = this.place([session])
    if (!group?.exists) throw new Error(`Den Ordner „${session.summary.cwd}“ dieser Session gibt es nicht mehr.`)
    const project = await this.projects.create({ path: group.path, name: group.name })
    this.sessions.adopt([importedSessionMeta(session, project, this.settings())])
    return this.sessions.list().find((meta) => meta.cli[session.provider]?.sessionId === id)?.id ?? null
  }

  /** The transcript of a Claude Code session in the accounts' folders, where it was written to last. */
  private async findClaude(id: string): Promise<CliSession | null> {
    let found: CliSession | null = null
    for (const { account, configDir } of this.accountsOf('claude')) {
      const file = await findTranscript(configDir, id)
      if (!file || (found && found.mtimeMs >= file.mtimeMs)) continue
      const text = await readFile(file.file, 'utf8').catch(() => null)
      const summary = text === null ? null : summarizeClaudeTranscript(text)
      if (summary && summary.messages > 0 && summary.cwd) found = { provider: 'claude', ...file, accountId: account.id, summary }
    }
    return found
  }

  /** A conversation the server of a CLI lists (Codex, Antigravity CLI), in the first account's folder that has it. */
  private async findListed(provider: ProviderId, id: string): Promise<CliSession | null> {
    for (const { account, configDir } of this.accountsOf(provider)) {
      const thread = (await this.providers.sessions(provider, account.id).catch(() => null))?.find((t) => t.id === id)
      if (thread) return listedSession(account, configDir, thread)
    }
    return null
  }
}

/** A conversation from a CLI's list as one to take over. */
function listedSession(account: Account, configDir: string, thread: CliSessionInfo): CliSession {
  const { id, cwd, title, firstPrompt, createdAt, updatedAt } = thread
  return { provider: account.provider, id, configDir, accountId: account.id, mtimeMs: updatedAt ?? createdAt ?? 0, summary: { cwd, title, firstPrompt, lastPrompt: null, createdAt, updatedAt } }
}
