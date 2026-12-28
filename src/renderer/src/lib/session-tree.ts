import { folderKey, subfolderSegments } from '@shared/folders'
import { nestProjects, projectsOf, type ProjectTreeNode } from '@shared/project-tree'
import type { Project, SessionMeta } from '@shared/types'

/** The helpers below each coordinator, the first started on top. */
export type HelperMap = ReadonlyMap<string, readonly SessionMeta[]>

/** A folder in a project that chats work in, as the sidebar shows it under the project. */
export interface FolderNode {
  /** Unique in the sidebar: the project and the folder. */
  id: string
  path: string
  /** Its name; `a/b` when `a` has no chats of its own and only `b` in it, so the tree stays flat. */
  name: string
  /** A worktree (`.claude/worktrees/<name>`, or a folder of one in `name`): named by itself, without those two levels. */
  worktree: boolean
  folders: FolderNode[]
  /** Its own chats: pinned first, then the latest. */
  sessions: SessionMeta[]
  /** Those of the whole project (`ProjectTree.helpers`). */
  helpers: HelperMap
  /** Chats in it and in the folders below, with the helpers of these. */
  count: number
  /** The latest of them, ms. */
  updatedAt: number
}

export interface ProjectTree {
  folders: FolderNode[]
  /** The chats in the project's own folder. */
  sessions: SessionMeta[]
  /** The helpers of the project's chats (`SessionMeta.helper`), by coordinator: they stand below it, wherever they work. */
  helpers: HelperMap
}

/** A project as the sidebar shows it. */
export interface ProjectEntry {
  project: Project
  /** Its chats (those the search finds while searching). */
  count: number
  tree: ProjectTree
}

/** A project's entry with what it was made of. */
export interface CachedEntry {
  path: string
  chats: readonly SessionMeta[]
  entry: ProjectEntry
}

/**
 * Every project with those of its chats (not archived) that `shows` leaves. `cache` keeps the entries
 * from one time to the next: a project nothing changed in comes back as the same object, so of a long
 * sidebar only the project whose chat changed renders again.
 */
export function projectEntries(
  projects: readonly Project[],
  sessions: readonly SessionMeta[],
  shows: ((meta: SessionMeta) => boolean) | null,
  cache: Map<string, CachedEntry>,
): ProjectEntry[] {
  const byProject = new Map<string, SessionMeta[]>(projects.map((p) => [p.id, []]))
  for (const meta of sessions) if (!meta.archived && (!shows || shows(meta))) byProject.get(meta.projectId)?.push(meta)
  for (const id of cache.keys()) if (!byProject.has(id)) cache.delete(id)
  return projects.map((project) => {
    const { id, path } = project
    const chats = byProject.get(id)!
    const had = cache.get(id)
    if (had && had.entry.project === project && had.path === path && had.chats.length === chats.length && had.chats.every((m, i) => m === chats[i]))
      return had.entry
    const entry: ProjectEntry = { project, count: chats.length, tree: projectTree(id, path, chats) }
    cache.set(id, { path, chats, entry })
    return entry
  })
}

/** A project of a separator nested by its folder (shared/project-tree.ts), with its entry. */
export interface NestedEntry {
  id: string
  path: string
  entry: ProjectEntry
}

export type ProjectNode = ProjectTreeNode<NestedEntry>

/** The projects of a separator as the tree of their folders, below the separator's folder (`base`). */
export function nestEntries(entries: readonly ProjectEntry[], base: string | null): ProjectNode[] {
  return nestProjects(
    entries.map((entry) => ({ id: entry.project.id, path: entry.project.path, entry })),
    base,
  )
}

/** The chats of a node of projects and of all below it, and how many: what it shows while folded. */
export function nodeChats(node: ProjectNode): { count: number; chats: SessionMeta[] } {
  const items = projectsOf(node)
  return { count: items.reduce((sum, item) => sum + item.entry.count, 0), chats: items.flatMap((item) => chatsIn(item.entry.tree)) }
}

const bySession = (a: SessionMeta, b: SessionMeta) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt

function childPath(parent: string, name: string): string {
  const separator = parent.includes('\\') || /^[a-z]:/i.test(parent) ? '\\' : '/'
  return /[\\/]$/.test(parent) ? `${parent}${name}` : `${parent}${separator}${name}`
}

interface Bucket {
  path: string
  name: string
  worktree: boolean
  folders: Map<string, Bucket>
  sessions: SessionMeta[]
}

/** Of `sessions`, the helpers whose coordinator is among them as well. One level: a helper has none of its own. */
export function helpersByChat(sessions: readonly SessionMeta[]): Map<string, SessionMeta[]> {
  const found = new Map<string, SessionMeta[]>()
  const own = new Set<string>()
  for (const meta of sessions) if (!meta.helper) own.add(meta.id)
  for (const meta of sessions) {
    if (!meta.helper || !own.has(meta.helper.of)) continue
    const list = found.get(meta.helper.of)
    if (list) list.push(meta)
    else found.set(meta.helper.of, [meta])
  }
  for (const list of found.values()) list.sort((a, b) => a.createdAt - b.createdAt)
  return found
}

/**
 * The chats of a project by the folders they work in, as the Claude Manager shows a project: every
 * level between the project and a chat's folder is a folder of its own, folders first, the latest on
 * top. A worktree (`.claude/worktrees/<name>`, Claude Code's and Nexa's) is one level, by its name. A
 * chat whose folder lies outside the project is one of the project's own. A helper stands below its
 * coordinator instead of in its folder, as long as that one is among `sessions` too.
 */
export function projectTree(projectId: string, projectPath: string, sessions: readonly SessionMeta[]): ProjectTree {
  const root: Bucket = { path: projectPath, name: '', worktree: false, folders: new Map(), sessions: [] }
  const helpers = helpersByChat(sessions)
  const helping = new Set([...helpers.values()].flat())
  for (const meta of sessions) {
    if (helping.has(meta)) continue
    let bucket = root
    const segments = meta.cwd ? subfolderSegments(meta.cwd, projectPath) : []
    for (let i = 0; i < segments.length; i++) {
      const worktree = segments[i] === '.claude' && segments[i + 1] === 'worktrees' && i + 2 < segments.length
      const segment = worktree ? segments[i + 2]! : segments[i]!
      const path = worktree ? childPath(childPath(childPath(bucket.path, '.claude'), 'worktrees'), segment) : childPath(bucket.path, segment)
      if (worktree) i += 2
      const key = folderKey(path)
      let next = bucket.folders.get(key)
      if (!next) {
        next = { path, name: segment, worktree, folders: new Map(), sessions: [] }
        bucket.folders.set(key, next)
      }
      bucket = next
    }
    bucket.sessions.push(meta)
  }

  const toNode = (bucket: Bucket): FolderNode => {
    let current = bucket
    let name = bucket.name
    let worktree = bucket.worktree
    // A folder with nothing but one folder in it shows as one level: `packages/core`.
    while (current.sessions.length === 0 && current.folders.size === 1) {
      current = current.folders.values().next().value!
      name = `${name}/${current.name}`
      worktree ||= current.worktree
    }
    const folders = [...current.folders.values()].map(toNode).sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name, 'de'))
    const own = [...current.sessions].sort(bySession)
    return {
      id: `${projectId}\n${folderKey(current.path)}`,
      path: current.path,
      name,
      worktree,
      folders,
      sessions: own,
      helpers,
      count: own.reduce((sum, s) => sum + 1 + (helpers.get(s.id)?.length ?? 0), 0) + folders.reduce((sum, f) => sum + f.count, 0),
      updatedAt: Math.max(0, ...own.map((s) => s.updatedAt), ...folders.map((f) => f.updatedAt)),
    }
  }

  return {
    folders: [...root.folders.values()].map(toNode).sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name, 'de')),
    sessions: [...root.sessions].sort(bySession),
    helpers,
  }
}

/**
 * The chats for „Angeheftet“ on top of the sidebar, as in the Claude Manager: the pinned ones of the
 * projects shown, the latest first. They stay in their projects too, so pinning moves nothing away.
 */
export function pinnedChats(sessions: readonly SessionMeta[], projectIds: ReadonlySet<string>): SessionMeta[] {
  return sessions.filter((m) => m.pinned && !m.archived && projectIds.has(m.projectId)).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** The archived chats of the projects shown, for the end of the sidebar. */
export function archivedChats(sessions: readonly SessionMeta[], projectIds: ReadonlySet<string>): SessionMeta[] {
  return sessions.filter((m) => m.archived && projectIds.has(m.projectId))
}

/** So long without a new prompt or answer, a project counts as quiet. */
export const QUIET_MS = 30 * 86_400_000
/** Fewer than that aren't worth folding away: the line that stands for them takes room too. */
const MIN_QUIET = 3

/** A project nothing happened in for `QUIET_MS`, nor was it added since. */
export function isQuiet(entry: ProjectEntry, now: number): boolean {
  const since = now - QUIET_MS
  return entry.project.createdAt < since && chatsIn(entry.tree).every((m) => m.updatedAt < since)
}

/**
 * The items of a separator (its projects, or the nodes of their tree) without those `quiet` says can fold
 * away. All stay when only a few would go, or when nothing else would be left under the heading (`others`:
 * it has chats of its own).
 */
export function withoutQuiet<T>(items: readonly T[], quiet: (item: T) => boolean, others: boolean): { shown: T[]; quiet: T[] } {
  const away = items.filter(quiet)
  if (away.length < MIN_QUIET || (away.length === items.length && !others)) return { shown: [...items], quiet: [] }
  return { shown: items.filter((item) => !away.includes(item)), quiet: away }
}

/** A chat named across devices: `<device>:<id>`, this device's with an empty device. */
export const chatKey = (device: string | null, id: string): string => `${device ?? ''}:${id}`

/**
 * The pinned chats of every device in the order the user dragged them into (`order`, by `chatKey`).
 * One that isn't in it was pinned since: those come first, the latest on top, so a new pin shows.
 */
export function orderPinned<T extends { key: string; meta: SessionMeta }>(rows: readonly T[], order: readonly string[]): T[] {
  const at = new Map(order.map((key, i) => [key, i]))
  const fresh = rows.filter((r) => !at.has(r.key)).sort((a, b) => b.meta.updatedAt - a.meta.updatedAt)
  const placed = rows.filter((r) => at.has(r.key)).sort((a, b) => at.get(a.key)! - at.get(b.key)!)
  return [...fresh, ...placed]
}

/**
 * The order after `moved` was dropped before `before` (null: at the end) of the list `shown`. A key of
 * `order` that isn't shown belongs to a device not loaded right now: it stays behind the shown key it
 * followed, so the device's chats come back where they were. `keep` says which of those stay at all
 * (not those of a device that is loaded: its chat was deleted or let go).
 */
export function movePinned(
  order: readonly string[],
  shown: readonly string[],
  moved: string,
  before: string | null,
  keep: (key: string) => boolean,
): string[] {
  const list = shown.filter((key) => key !== moved)
  const at = before === null ? -1 : list.indexOf(before)
  list.splice(at < 0 ? list.length : at, 0, moved)

  const visible = new Set(shown)
  const behind = new Map<string | null, string[]>()
  let anchor: string | null = null
  for (const key of order) {
    if (visible.has(key)) {
      // Not behind the moved one: that would take them along to its new place.
      if (key !== moved) anchor = key
      continue
    }
    if (keep(key)) behind.set(anchor, [...(behind.get(anchor) ?? []), key])
  }
  return [...(behind.get(null) ?? []), ...list.flatMap((key) => [key, ...(behind.get(key) ?? [])])]
}

/** The chats of a project or folder with their helpers and those in the folders below. */
export function chatsIn(node: ProjectTree): SessionMeta[] {
  return [...node.sessions.flatMap((s) => [s, ...(node.helpers.get(s.id) ?? [])]), ...node.folders.flatMap(chatsIn)]
}

/** The ids of the folders down to the one a chat works in, to open them when it is shown. */
export function foldersOf(tree: ProjectTree, sessionId: string): string[] {
  const shown = [...tree.helpers].find(([, helpers]) => helpers.some((h) => h.id === sessionId))?.[0] ?? sessionId
  const search = (folders: readonly FolderNode[]): string[] | null => {
    for (const folder of folders) {
      if (folder.sessions.some((s) => s.id === shown)) return [folder.id]
      const below = search(folder.folders)
      if (below) return [folder.id, ...below]
    }
    return null
  }
  return search(tree.folders) ?? []
}
