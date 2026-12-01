import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PermissionMode } from '@shared/chat'
import type { SessionMeta } from '@shared/types'
import { isPlainObject } from '@shared/utils'

/**
 * What Claude Desktop knows of its Code sessions besides Claude Code's transcripts, which it keeps in
 * `~/.claude/projects` like the terminal does: its own list, a file per session in
 * `<appData>/Claude/claude-code-sessions/<account>/<organization>/local_<id>.json` with the name it
 * shows, whether it is archived, and the model, effort and mode it runs with. Sessions without a folder
 * of the user's run in folders of its own under `scratch-workspaces`. The format is Claude Desktop's
 * own and undocumented (looked at with its files of December 2026): what isn't there as expected is left
 * out, the transcript still comes over as any other. Only read.
 */

export interface DesktopSession {
  /** Claude Code's session id (`cliSessionId`). */
  id: string
  title: string | null
  archived: boolean
  model: string | null
  /** Null when it follows the default (`effortInherited`). */
  effort: string | null
  permissionMode: PermissionMode | null
}

/** Claude Desktop's data folder in the system's folder for app data (`app.getPath('appData')`). */
export function claudeDesktopDir(appData: string): string {
  return join(appData, 'Claude')
}

/** Where Claude Desktop puts sessions without a folder of the user's: a folder each below it. */
export function scratchFolder(desktopDir: string): string {
  return join(desktopDir, 'scratch-workspaces')
}

/** Claude Code's modes, as Claude Desktop keeps them, in Nexa's words. */
const MODES: Record<string, PermissionMode> = {
  default: 'ask',
  acceptEdits: 'edits',
  plan: 'plan',
  auto: 'auto',
  bypassPermissions: 'full',
}

/** One session file; null when it names no Claude Code session. `archived`: the ids in `archived-sessions.idx`. */
export function parseDesktopSession(raw: unknown, archived: ReadonlySet<string> = new Set()): DesktopSession | null {
  if (!isPlainObject(raw)) return null
  const id = typeof raw.cliSessionId === 'string' && /^[\w-]+$/.test(raw.cliSessionId) ? raw.cliSessionId : null
  if (!id) return null
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)
  const own = typeof raw.sessionId === 'string' ? raw.sessionId : null
  const effort = raw.effortInherited === true ? null : text(raw.effort)
  return {
    id,
    title: text(raw.title),
    archived: raw.isArchived === true || (own !== null && archived.has(own)),
    model: text(raw.model),
    effort: effort && /^[a-z]+$/.test(effort) ? effort : null,
    permissionMode: typeof raw.permissionMode === 'string' ? (MODES[raw.permissionMode] ?? null) : null,
  }
}

/** The session ids (`local_<uuid>`) in an `archived-sessions.idx`; none when it isn't as expected. */
export function parseArchivedIndex(text: string): string[] {
  try {
    const raw = JSON.parse(text) as unknown
    const ids = isPlainObject(raw) && Array.isArray(raw.archived) ? raw.archived : []
    return ids.filter((id): id is string => typeof id === 'string')
  } catch {
    return []
  }
}

/** Claude Desktop's Code sessions by Claude Code's session id; none without Claude Desktop. */
export async function readDesktopSessions(desktopDir: string): Promise<Map<string, DesktopSession>> {
  const found = new Map<string, DesktopSession>()
  const root = join(desktopDir, 'claude-code-sessions')
  for (const account of await subfolders(root)) {
    for (const organization of await subfolders(join(root, account))) {
      const dir = join(root, account, organization)
      const names = await readdir(dir).catch(() => [] as string[])
      const archived = new Set(
        parseArchivedIndex(
          await readFile(join(dir, 'archived-sessions.idx'), 'utf8').catch(() => ''),
        ),
      )
      for (const name of names) {
        if (!/^local_[\w-]+\.json$/.test(name)) continue
        const raw = await readFile(join(dir, name), 'utf8')
          .then((text) => JSON.parse(text) as unknown)
          .catch(() => null)
        const session = parseDesktopSession(raw, archived)
        if (session) found.set(session.id, session)
      }
    }
  }
  return found
}

async function subfolders(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

/** What a chat takes over from Claude Desktop: the name shown there, the archive, model, effort and mode. */
export function desktopMeta(session: DesktopSession): Partial<SessionMeta> {
  return {
    ...(session.title ? { title: session.title, titleSource: 'user' as const } : {}),
    ...(session.archived ? { archived: true } : {}),
    ...(session.model ? { model: session.model } : {}),
    ...(session.effort ? { effort: session.effort } : {}),
    ...(session.permissionMode ? { permissionMode: session.permissionMode } : {}),
  }
}
