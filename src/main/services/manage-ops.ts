import { mkdir, readdir, rmdir, stat } from 'node:fs/promises'
import { basename, dirname, join, parse, resolve } from 'node:path'
import { folderKey, inFolder } from '@shared/folders'
import type { FormField } from '@shared/chat'
import type { ManageAnswer, ManageCaller, ManageConfirmed } from '@shared/manage'
import { nestProjects, type ProjectTreeNode } from '@shared/project-tree'
import { DEFAULT_SECTION_ID, isSectionRoot, sectionIdOf } from '@shared/sections'
import type { AppSettings, Project, ProjectSection, SessionMeta, SessionMoveInput, SessionRemoveResult } from '@shared/types'
import { moveFolder, planCliRelocation, type CliFolders } from '../accounts/project-relocate'
import type { FolderLocker } from '../lib/folder-lockers'
import { findRepos, repairWorktreesAfterMove, repoOf, repoStateText, repoStatus } from '../lib/git-repos'
import { trueCase } from '../lib/path-spelling'
import type { ProgramInfo } from '../lib/programs'
import { ownProcesses, parentsFirst, pickPrograms } from '../lib/programs'
import { checklistField } from '../mcp/ask-tool'
import { nameKey, resolveChat } from '../mcp/chat-tools'
import type { ChatCheck, MemoryTaken, PeerChat } from './session-service'

/**
 * What Nexa's manage tools do on this device (main/mcp/manage-tools.ts decides where a call goes and
 * asks the user). Each answers in words for the agent, or with what the user has to confirm first:
 * the second call, with the user's answer, acts. Projects, separators and chats change as they do in
 * the sidebar; moving a project's folder takes the CLIs' files along (accounts/project-relocate.ts),
 * ends Nexa's own terminals and processes that hold it once the user ticked them, names who else holds
 * it, mends git's worktrees and checks the chats afterwards.
 */

/** A terminal of Nexa's beside a chat, with its shell's process. */
interface TerminalProcess {
  id: string
  sessionId: string
  pid: number
  cwd: string
}

/** What holds a folder, as far as Nexa can tell. */
interface Holders {
  terminals: TerminalProcess[]
  /** What Nexa started besides (MCP servers of a CLI, `!` commands); `sessionId`: the chat whose CLI it runs under. */
  nexa: { pid: number; name: string; path: string; sessionId: string | null }[]
  /** Programs outside of Nexa. */
  others: { pid: number; name: string; path: string }[]
}

/** What the user ticked to end before the move. */
interface Ends {
  terminals: TerminalProcess[]
  processes: Holders['nexa']
}

export interface ManageDeps {
  projects: {
    list(): Project[]
    get(id: string): Project | undefined
    byPath(path: string): Project | undefined
    create(input: { path: string; name?: string; create?: boolean; sectionId?: string }): Promise<Project>
    update(id: string, patch: { name?: string }): Promise<Project>
    remove(id: string): Promise<void>
    sections(): ProjectSection[]
    createSection(input: { name?: string; path?: string; after?: string }): Promise<ProjectSection>
    updateSection(id: string, patch: { name?: string; path?: string | null }): Promise<ProjectSection>
    removeSection(id: string): Promise<void>
    moveTo(id: string, sectionId: string): Promise<void>
    /** Puts a project after another, or first or last, under its separator or `sectionId`. */
    place(id: string, where: { sectionId?: string; after?: string; position?: 'first' | 'last' }): Promise<void>
    gather(sectionId: string): Promise<void>
    remapFolders(from: string, to: string): Promise<{ projects: string[]; undo: () => Promise<void> }>
  }
  sessions: {
    list(): SessionMeta[]
    peerChats(): PeerChat[]
    move(id: string, target: SessionMoveInput, options?: { whileWorking?: boolean }): Promise<SessionMeta>
    update(id: string, patch: { archived?: boolean }): Promise<SessionMeta>
    remove(ids: readonly string[]): Promise<SessionRemoveResult>
    removeProject(projectId: string): Promise<SessionRemoveResult>
    isBusy(id: string): boolean
    chatsIn(folder: string): string[]
    releaseFolder(folder: string, except?: string | null): Promise<string[]>
    remapFolders(from: string, to: string, movedFile?: (path: string) => string | null): { ids: string[]; undo: () => void }
    pauseOthers(by: string, interrupt: boolean, title?: string): Promise<{ stopped: string[]; working: string[]; interrupted: string[] }>
    resumeOthers(by: string | null): Promise<{ by: string; continued: string[] } | null>
    afterTurn(id: string, label: string, task: () => Promise<void>): void
    send(id: string, input: { text: string }): Promise<void>
    stop(id: string): Promise<void>
    /** The process of each chat's CLI that runs. */
    runPids(): { sessionId: string; pid: number }[]
    checkChats(folder?: string, repair?: boolean): Promise<ChatCheck[]>
    takeMemory(id: string, from: string, mode: 'copy' | 'move' | 'auto'): Promise<MemoryTaken | null>
  }
  settings: { get(): AppSettings; update(patch: { defaults: { projectId: string } }): Promise<unknown> }
  /** The config folders of the CLIs' accounts, whose files a folder that moves takes along. */
  cliFolders(): CliFolders
  trash(path: string): Promise<void>
  /** The file trees let go of a folder about to move (FileTreeService.release). */
  releaseTrees(folder: string): void
  programs: { list(): Promise<ProgramInfo[]>; close(pid: number, force: boolean): Promise<void>; running(pid: number): boolean }
  /** Nexa's terminals beside the chats. */
  terminals: { processes(): TerminalProcess[]; kill(id: string): void }
  /** Who holds a folder open (lib/folder-lockers.ts). */
  lockers(folder: string): Promise<FolderLocker[]>
}

type Args = Record<string, unknown>

const ok = (text: string): ManageAnswer => ({ text })
const fail = (text: string): ManageAnswer => ({ text, isError: true })

/** A refusal in words for the agent; `run` answers it as an error. */
class Refusal extends Error {}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function str(args: Args, key: string): string {
  const value = args[key]
  return typeof value === 'string' ? value.trim() : ''
}

/** A list of texts; one text counts as a list of one. */
function strings(args: Args, key: string): string[] {
  const value = args[key]
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
  return [...new Set(list.filter((v): v is string => typeof v === 'string' && !!v.trim()).map((v) => v.trim()))]
}

/** „1 Chat“, „3 Chats“. */
function count(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )
const isDirectory = (path: string) =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  )
const isEmptyDir = async (path: string) => (await isDirectory(path)) && (await readdir(path)).length === 0
const driveOf = (path: string) => parse(resolve(path)).root.toLowerCase()

/** One row of a checklist the user ticks off: what it shows, and what it stands for. */
interface Row<T> {
  value: string
  detail: string
  item: T
}

/** Rows with values told apart: two chats of the same title get a number. */
function rows<T>(items: readonly T[], label: (item: T) => string, detail: (item: T) => string): Row<T>[] {
  const seen = new Map<string, number>()
  return items.map((item) => {
    const base = label(item)
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return { value: n === 1 ? base : `${base} (${n})`, detail: detail(item), item }
  })
}

/** The rows the user left ticked in the confirmed form (in the field `key`). */
function ticked<T>(list: readonly Row<T>[], confirmed: ManageConfirmed, key = 'items'): T[] {
  const raw = confirmed[key]
  const values = Array.isArray(raw) ? new Set(raw.filter((v): v is string => typeof v === 'string')) : new Set<string>()
  return list.filter((row) => values.has(row.value)).map((row) => row.item)
}

function checklist<T>(label: string, list: readonly Row<T>[], key = 'items'): FormField {
  return checklistField(key, { label, items: list.map((row) => ({ value: row.value, detail: row.detail })) })
}

/** Windows' codes for a folder something holds open. */
const LOCKED = /\b(EBUSY|EPERM|EACCES|ENOTEMPTY)\b/

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** How closing a program went: what counts is whether it is gone, not what taskkill said. */
type Closed = { gone: true; along?: boolean; note?: string } | { gone: false; error: string }

export class ManageOps {
  constructor(private readonly deps: ManageDeps) {}

  /**
   * Runs one manage tool for `caller` (null: none, e.g. a test); `confirmed`: the user's answer to the
   * form the first call gave back. Never throws: what fails comes back as an error in words.
   */
  async run(caller: ManageCaller | null, tool: string, args: Args, confirmed: ManageConfirmed | null): Promise<ManageAnswer> {
    try {
      return await this.dispatch(caller, tool, args, confirmed)
    } catch (error) {
      return fail(message(error))
    }
  }

  private dispatch(caller: ManageCaller | null, tool: string, args: Args, confirmed: ManageConfirmed | null): Promise<ManageAnswer> | ManageAnswer {
    // A chat of this device; one of another device is no chat here.
    const own = caller && !caller.device ? caller.sessionId : null
    switch (tool) {
      case 'project_list':
        return this.projectList()
      case 'project_create':
        return this.projectCreate(args)
      case 'project_update':
        return this.projectUpdate(args)
      case 'project_remove':
        return this.projectRemove(args, own, confirmed)
      case 'section_create':
        return this.sectionCreate(args)
      case 'section_update':
        return this.sectionUpdate(args)
      case 'section_remove':
        return this.sectionRemove(args)
      case 'chat_move':
        return this.chatMove(args, own)
      case 'chat_archive':
        return this.chatArchive(args, own, confirmed)
      case 'chat_delete':
        return this.chatDelete(args, own, confirmed)
      case 'project_relocate':
        return this.relocate(args, own, confirmed)
      case 'project_check':
        return this.check(args)
      case 'chats_pause':
        return this.pause(args, caller)
      case 'chats_resume':
        return this.resume(caller)
      case 'files_trash':
        return this.filesTrash(args, confirmed)
      case 'programs_close':
        return this.programsClose(args, confirmed)
      default:
        return fail(`Nexa has no manage tool "${tool}".`)
    }
  }

  // Looking things up ---------------------------------------------------------------------------

  private project(ref: string): Project {
    if (!ref) throw new Refusal('Name the project: its name, id or folder (project_list shows them).')
    const all = this.deps.projects.list()
    const byId = all.find((p) => p.id === ref)
    if (byId) return byId
    if (/[\\/]/.test(ref)) {
      const byPath = this.deps.projects.byPath(resolve(ref))
      if (byPath) return byPath
      throw new Refusal(`No project has the folder ${ref}. project_list shows them; project_create makes one.`)
    }
    const key = nameKey(ref)
    const exact = all.filter((p) => nameKey(p.name) === key)
    const fits = exact.length ? exact : all.filter((p) => nameKey(p.name).includes(key))
    if (fits.length === 1) return fits[0]!
    if (fits.length) throw new Refusal(`"${ref}" fits ${fits.length} projects: ${fits.map((p) => `"${p.name}" (${p.path}, id ${p.id})`).join(', ')}. Name it by its id or folder.`)
    throw new Refusal(`No project is called "${ref}". project_list shows them.`)
  }

  private section(ref: string): ProjectSection {
    if (!ref) throw new Refusal('Name the separator: its name, id or folder (project_list shows them).')
    const all = this.deps.projects.sections()
    const byId = all.find((s) => s.id === ref)
    if (byId) return byId
    if (/[\\/]/.test(ref)) {
      const byPath = all.find((s) => s.path && folderKey(s.path) === folderKey(resolve(ref)))
      if (byPath) return byPath
    }
    const key = nameKey(ref)
    const exact = all.filter((s) => nameKey(s.name) === key)
    const fits = exact.length ? exact : all.filter((s) => nameKey(s.name).includes(key))
    if (fits.length === 1) return fits[0]!
    if (fits.length) throw new Refusal(`"${ref}" fits ${fits.length} separators: ${fits.map((s) => `"${s.name}" (id ${s.id})`).join(', ')}. Name it by its id.`)
    throw new Refusal(`No separator is called "${ref}". project_list shows them.`)
  }

  /** The chats the refs name; `own`: the caller's chat, which "self", its id or its title name too. */
  private chats(refs: readonly string[], own: string | null): { chats: PeerChat[]; errors: string[] } {
    if (!refs.length) throw new Refusal('Name the chats (chats: their titles or ids from chat_list).')
    const peers = this.deps.sessions.peerChats()
    const mine = own ? peers.find((chat) => chat.id === own) : undefined
    const chats: PeerChat[] = []
    const errors: string[] = []
    for (const ref of refs) {
      if (mine && (ref === mine.id || ref.toLowerCase() === 'self' || nameKey(ref) === nameKey(mine.title))) {
        if (!chats.includes(mine)) chats.push(mine)
        continue
      }
      const match = resolveChat(ref, peers, own ?? '')
      if ('chat' in match) {
        if (!chats.includes(match.chat)) chats.push(match.chat)
      } else errors.push(`${ref}: ${match.error}`)
    }
    return { chats, errors }
  }

  private title(id: string): string {
    return this.deps.sessions.peerChats().find((chat) => chat.id === id)?.title ?? id
  }

  private titles(ids: readonly string[]): string {
    return ids.map((id) => `"${this.title(id)}"`).join(', ')
  }

  private defaultProject(): Project | undefined {
    const id = this.deps.settings.get().defaults.projectId
    return id ? this.deps.projects.get(id) : undefined
  }

  private async setDefault(id: string): Promise<void> {
    await this.deps.settings.update({ defaults: { projectId: id } })
  }

  // Projects and separators ------------------------------------------------------------------------

  private projectList(): ManageAnswer {
    const { projects } = this.deps
    const counts = new Map<string, { all: number; archived: number }>()
    for (const meta of this.deps.sessions.list()) {
      const entry = counts.get(meta.projectId) ?? { all: 0, archived: 0 }
      entry.all++
      if (meta.archived) entry.archived++
      counts.set(meta.projectId, entry)
    }
    const all = projects.list()
    const sections = projects.sections()
    const fallback = this.defaultProject()
    const lines = [
      fallback
        ? `Default project for new chats: "${fallback.name}" (id ${fallback.id}).`
        : `No default project is set: new chats go into the first project of the sidebar${all[0] ? `, "${all[0].name}"` : ''}. project_update with default: true sets one.`,
    ]
    const describe = (p: Project) => {
      const n = counts.get(p.id) ?? { all: 0, archived: 0 }
      return `"${p.name}": ${p.path} (id ${p.id}), ${n.all} chats${n.archived ? ` (${n.archived} archived)` : ''}${fallback?.id === p.id ? ', default' : ''}`
    }
    // The sidebar's tree (shared/project-tree.ts): subprojects below the project whose folder they lie in,
    // folders without a project of their own as groups.
    const nested = this.deps.settings.get().appearance.nestProjects
    const write = (nodes: readonly ProjectTreeNode<Project>[], depth: number) => {
      for (const node of nodes) {
        const indent = '  '.repeat(depth)
        lines.push(node.kind === 'project' ? `${indent}- ${describe(node.project)}` : `${indent}- folder ${node.name}\\ (${node.path}), no project of its own:`)
        write(node.children, depth + 1)
      }
    }
    for (const section of sections) {
      const own = all.filter((p) => sectionIdOf(p, sections) === section.id)
      if (!own.length && section.id === DEFAULT_SECTION_ID && sections.length > 1) continue
      lines.push('', `Separator "${section.name}" (id ${section.id}${section.path ? `, folder ${section.path}` : ''}):`)
      if (!own.length) lines.push('- no projects')
      if (!nested) {
        for (const p of own) lines.push(`- ${describe(p)}`)
        continue
      }
      const root = own.find((p) => isSectionRoot(p, section))
      if (root) lines.push(`- ${describe(root)} (the separator's own folder)`)
      write(
        nestProjects(
          own.filter((p) => p !== root),
          section.path ?? null,
        ),
        0,
      )
    }
    if (nested && all.some((p) => all.some((q) => q !== p && sectionIdOf(p, sections) === sectionIdOf(q, sections) && inFolder(p.path, q.path) && folderKey(p.path) !== folderKey(q.path)))) {
      lines.push('', 'Indented: subprojects, whose folder lies in the project above them; the sidebar shows them so.')
    }
    return ok(lines.join('\n'))
  }

  private async projectCreate(args: Args): Promise<ManageAnswer> {
    const path = str(args, 'path')
    if (!path) return fail('project_create needs the folder (path).')
    const section = str(args, 'section') ? this.section(str(args, 'section')) : undefined
    const before = this.deps.projects.byPath(resolve(path))
    const project = await this.deps.projects.create({
      path,
      ...(str(args, 'name') ? { name: str(args, 'name') } : {}),
      ...(args.createFolder === true ? { create: true } : {}),
      ...(section ? { sectionId: section.id } : {}),
    })
    if (before && section) await this.deps.projects.moveTo(project.id, section.id)
    if (args.default === true) await this.setDefault(project.id)
    // In the folder of another project of its separator, the sidebar shows it below that one.
    const sections = this.deps.projects.sections()
    const own = sectionIdOf(this.deps.projects.get(project.id) ?? project, sections)
    const parent = this.deps.settings.get().appearance.nestProjects
      ? this.deps.projects
          .list()
          .filter((p) => p.id !== project.id && sectionIdOf(p, sections) === own && folderKey(p.path) !== folderKey(project.path) && inFolder(project.path, p.path))
          .sort((a, b) => b.path.length - a.path.length)[0]
      : undefined
    return ok(
      `${before ? 'The project existed already' : 'Created the project'} "${project.name}" for ${project.path} (id ${project.id})${section ? ` under "${section.name}"` : ''}${parent ? `, a subproject of "${parent.name}"` : ''}${args.default === true ? '; new chats go into it from now on' : ''}.`,
    )
  }

  private async projectUpdate(args: Args): Promise<ManageAnswer> {
    const project = this.project(str(args, 'project'))
    if (str(args, 'path')) {
      return fail('project_update does not change the folder: project_relocate does, with moveFolder: false when the folder is at its new place already.')
    }
    // All of it checked before anything changes.
    const sections = this.deps.projects.sections()
    const after = str(args, 'after') ? this.project(str(args, 'after')) : undefined
    const position = args.position === 'first' || args.position === 'last' ? args.position : undefined
    if (after && position) return fail('Give after or position, not both.')
    if (after?.id === project.id) return fail('A project cannot come after itself.')
    const section = str(args, 'section') ? this.section(str(args, 'section')) : undefined
    if (section && after && sectionIdOf(after, sections) !== section.id) {
      return fail(`"${after.name}" is not under "${section.name}"; after needs a project of the separator it goes under.`)
    }
    // The name the agent knows it by, also once it's renamed.
    const name = project.name
    const done: string[] = []
    if (str(args, 'name')) {
      await this.deps.projects.update(project.id, { name: str(args, 'name') })
      done.push(`renamed to "${str(args, 'name')}"`)
    }
    if (after || position) {
      await this.deps.projects.place(project.id, { ...(section ? { sectionId: section.id } : {}), ...(after ? { after: after.id } : { position }) })
      const where = after ? `after "${after.name}"` : position === 'first' ? 'first' : 'last'
      // After a project of another separator, it goes under that one.
      const to = section ?? (after ? sections.find((s) => s.id === sectionIdOf(after, sections)) : undefined)
      done.push(to && to.id !== sectionIdOf(project, sections) ? `put under "${to.name}", ${where}` : `moved ${where} under its separator`)
    } else if (section) {
      await this.deps.projects.moveTo(project.id, section.id)
      done.push(`put under "${section.name}"`)
    }
    if (args.default === true) {
      await this.setDefault(project.id)
      done.push('made the default project for new chats')
    } else if (args.default === false && this.defaultProject()?.id === project.id) {
      await this.setDefault('')
      done.push('no longer the default project (new chats go into the first project of the sidebar)')
    }
    if (!done.length) return fail('Nothing to change: give name, section, after, position or default.')
    return ok(`Project "${name}": ${done.join(', ')}.`)
  }

  private async projectRemove(args: Args, own: string | null, confirmed: ManageConfirmed | null): Promise<ManageAnswer> {
    const project = this.project(str(args, 'project'))
    const chats = this.deps.sessions.list().filter((meta) => meta.projectId === project.id)
    if (own && chats.some((meta) => meta.id === own)) return fail('Your own chat is in this project; move it first (chat_move) or have the user remove the project.')
    const working = chats.filter((meta) => this.deps.sessions.isBusy(meta.id)).map((meta) => meta.id)
    if (working.length) return fail(`These chats of the project are working: ${this.titles(working)}. Wait for them or pause them (chats_pause with interrupt: true).`)
    if (!confirmed) {
      const archived = chats.filter((meta) => meta.archived).length
      return {
        confirm: {
          title: `Projekt „${project.name}“ entfernen?`,
          description: [
            `Der Ordner \`${project.path}\` bleibt, wie er ist.`,
            chats.length
              ? `Mit dem Projekt gehen seine ${count(chats.length, 'Chat', 'Chats')}${archived ? ` (${archived} davon archiviert)` : ''} aus Nexa, wie beim Entfernen in der Seitenleiste.`
              : 'Es hat keine Chats.',
          ].join('\n\n'),
          submitLabel: 'Entfernen',
        },
      }
    }
    const removed = await this.deps.sessions.removeProject(project.id)
    await this.deps.projects.remove(project.id)
    if (this.deps.settings.get().defaults.projectId === project.id) await this.setDefault('')
    return ok(`Removed the project "${project.name}" and ${count(removed.removed.length, 'chat', 'chats')}; the folder ${project.path} stays.`)
  }

  private async sectionCreate(args: Args): Promise<ManageAnswer> {
    const after = str(args, 'after') ? this.section(str(args, 'after')) : undefined
    const path = str(args, 'path')
    if (path && !(await isDirectory(resolve(path)))) {
      if (args.createFolder !== true) return fail(`There is no folder ${path}; createFolder: true makes it.`)
      await mkdir(resolve(path), { recursive: true })
    }
    const section = await this.deps.projects.createSection({
      ...(str(args, 'name') ? { name: str(args, 'name') } : {}),
      ...(path ? { path } : {}),
      ...(after ? { after: after.id } : {}),
    })
    // Its folder's projects come under it, as when the user makes one.
    if (section.path) await this.deps.projects.gather(section.id)
    return ok(`Separator "${section.name}" (id ${section.id})${section.path ? ` for ${section.path}; the projects in that folder are under it now` : ''}.`)
  }

  private async sectionUpdate(args: Args): Promise<ManageAnswer> {
    const section = this.section(str(args, 'section'))
    const patch: { name?: string; path?: string | null } = {}
    if (str(args, 'name')) patch.name = str(args, 'name')
    if (args.path === null || (typeof args.path === 'string' && !args.path.trim())) patch.path = null
    else if (str(args, 'path')) {
      if (!(await isDirectory(resolve(str(args, 'path'))))) return fail(`There is no folder ${str(args, 'path')}.`)
      patch.path = str(args, 'path')
    }
    if (!Object.keys(patch).length) return fail('Nothing to change: give name or path.')
    const next = await this.deps.projects.updateSection(section.id, patch)
    if (patch.path) await this.deps.projects.gather(next.id)
    return ok(`Separator "${next.name}"${next.path ? ` stands for ${next.path}` : ' stands for no folder'}.`)
  }

  private async sectionRemove(args: Args): Promise<ManageAnswer> {
    const section = this.section(str(args, 'section'))
    await this.deps.projects.removeSection(section.id)
    return ok(`Removed the separator "${section.name}"; its projects are under the first one now.`)
  }

  // Chats ----------------------------------------------------------------------------------------

  private async chatMove(args: Args, own: string | null): Promise<ManageAnswer> {
    const projectRef = str(args, 'project')
    // As the disk spells it: Windows takes `…\Vogelperspektive` for `…\vogelperspektive`, the CLIs don't.
    const folder = str(args, 'folder') ? await trueCase(resolve(str(args, 'folder'))) : ''
    if (!projectRef && !folder) return fail('chat_move needs the project or the folder to move the chats to.')
    const memory = args.memory === 'copy' || args.memory === 'move' ? args.memory : null
    const project = projectRef ? this.project(projectRef) : null
    if (folder && !(await isDirectory(folder))) return fail(`There is no folder ${folder}.`)
    if (project && folder && !inFolder(folder, project.path)) return fail(`${folder} doesn't lie in the project "${project.name}" (${project.path}).`)
    const lines: string[] = []
    const holder = project ?? this.innermostProject(folder)
    if (holder) {
      const real = await trueCase(holder.path)
      if (real !== holder.path && folderKey(real) === folderKey(holder.path)) {
        await this.deps.projects.remapFolders(holder.path, real)
        this.deps.sessions.remapFolders(holder.path, real)
        lines.push(`- The project "${holder.name}" is spelled as on disk now: ${real}`)
      }
    }
    const projectPath = project ? await trueCase(project.path) : ''
    const { chats, errors } = this.chats(strings(args, 'chats'), own)
    lines.push(...errors.map((e) => `- ${e}`))
    const takeMemory = async (id: string, before: string): Promise<string> => {
      const took = await this.deps.sessions.takeMemory(id, before, memory ?? 'auto').catch((error: unknown) => ({ error: message(error) }))
      if (!took) return ''
      if ('error' in took) return `; its memory stayed: ${took.error}`
      if (took.mode === 'stayed') {
        const users = [...(took.chats ? [count(took.chats, 'other chat', 'other chats')] : []), ...(took.transcripts ? [count(took.transcripts, 'session of Claude Code', 'sessions of Claude Code')] : [])]
        return `; its memory stayed with the old folder, where ${users.join(' and ')} still work (memory: copy takes it along too)`
      }
      const renamed = took.renamed.map(([file, name]) => `${file} as ${name}`)
      return `; memory ${took.mode === 'copy' ? 'copied' : 'moved'}${memory ? '' : ' along, as no other chat works in the old folder'} (${count(took.files, 'file', 'files')}${renamed.length ? `; the new folder has some differently, these came under another name: ${renamed.join(', ')}` : ''}${took.conflicts.length ? `; left where it was, as the new folder has them differently: ${took.conflicts.join(', ')}` : ''})`
    }
    for (const chat of chats) {
      // Only the project named: a chat whose folder lies in it already keeps that folder.
      const keeps = !folder && inFolder(chat.folder, project!.path) && folderKey(chat.folder) !== folderKey(project!.path)
      const cwd = folder || (keeps ? await trueCase(chat.folder) : '')
      const target: SessionMoveInput = project ? { projectId: project.id, ...(cwd ? { cwd } : {}) } : { folder }
      const after = cwd || projectPath
      // Written otherwise only: still the same folder, the CLI notices nothing.
      const sameFolder = folderKey(chat.folder) === folderKey(after)
      try {
        if (chat.id === own && !sameFolder) {
          // Its own CLI works in the folder it leaves: after the turn, once that has ended.
          this.deps.sessions.afterTurn(own, `„${chat.title}“ verschieben`, async () => {
            await this.deps.sessions.move(own, target)
            await takeMemory(own, chat.folder)
          })
          lines.push(`- "${chat.title}" (this chat): moves to ${after} as soon as your turn ends${memory ? `, its memory along (${memory})` : ''}`)
          continue
        }
        if (this.deps.sessions.isBusy(chat.id) && !sameFolder) {
          lines.push(`- "${chat.title}": not moved, it is working; wait for it or pause it (chats_pause with interrupt: true)`)
          continue
        }
        const meta = await this.deps.sessions.move(chat.id, target, { whileWorking: sameFolder })
        const now = this.deps.projects.get(meta.projectId)
        const memoryNote = sameFolder ? '' : await takeMemory(chat.id, chat.folder)
        lines.push(`- "${chat.title}": now in "${now?.name ?? '?'}"${meta.cwd ? `, folder ${meta.cwd}` : ''}${memoryNote}`)
      } catch (error) {
        lines.push(`- "${chat.title}": ${message(error)}`)
      }
    }
    return ok(lines.join('\n'))
  }

  /** The project a folder lies in, the innermost when projects lie in one another. */
  private innermostProject(folder: string): Project | null {
    if (!folder) return null
    return this.deps.projects
      .list()
      .filter((p) => inFolder(folder, p.path))
      .sort((a, b) => b.path.length - a.path.length)[0] ?? null
  }

  private async chatArchive(args: Args, own: string | null, confirmed: ManageConfirmed | null): Promise<ManageAnswer> {
    const archive = args.archived !== false
    const { chats, errors } = this.chats(strings(args, 'chats'), own)
    const list = chats.filter((chat) => chat.id !== own && chat.archived !== archive)
    const notes = [
      ...errors,
      ...(chats.some((chat) => chat.id === own) ? ['The chat you are in stays as it is.'] : []),
      ...chats.filter((chat) => chat.id !== own && chat.archived === archive).map((chat) => `"${chat.title}" is ${archive ? 'archived' : 'in the sidebar'} already.`),
    ]
    if (!list.length) return fail(['Nothing to do.', ...notes].join('\n'))
    const table = rows(list, (chat) => chat.title, (chat) => `${chat.project} · ${chat.folder}`)
    if (archive && !confirmed) {
      return {
        confirm: {
          title: `${count(list.length, 'Chat', 'Chats')} archivieren?`,
          description: 'Archivierte Chats verschwinden aus der Seitenleiste und bleiben unter „Archiv“; zurückholen geht jederzeit.',
          fields: [checklist('Chats', table)],
          submitLabel: 'Archivieren',
        },
      }
    }
    const picked = archive ? ticked(table, confirmed!) : list
    for (const chat of picked) await this.deps.sessions.update(chat.id, { archived: archive })
    const left = list.length - picked.length
    return ok(
      [`${archive ? 'Archived' : 'Brought back'}: ${picked.map((chat) => `"${chat.title}"`).join(', ') || 'none'}.`, ...(left ? [`The user left ${left} unticked; they stay.`] : []), ...notes].join('\n'),
    )
  }

  private async chatDelete(args: Args, own: string | null, confirmed: ManageConfirmed | null): Promise<ManageAnswer> {
    const { chats, errors } = this.chats(strings(args, 'chats'), own)
    const list = chats.filter((chat) => chat.id !== own)
    const notes = [...errors, ...(list.length < chats.length ? ['The chat you are in is not deleted from within.'] : [])]
    if (!list.length) return fail(['Nothing to delete.', ...notes].join('\n'))
    const table = rows(
      list,
      (chat) => chat.title,
      (chat) => `${chat.project} · ${chat.folder}${this.deps.sessions.isBusy(chat.id) ? ' · arbeitet gerade' : ''}${chat.archived ? ' · archiviert' : ''}`,
    )
    if (!confirmed) {
      const withCli = this.deps.settings.get().chat.deleteCliConversations
      return {
        confirm: {
          title: `${count(list.length, 'Chat', 'Chats')} löschen?`,
          description: withCli
            ? 'Die Chats gehen aus Nexa, die Unterhaltungen der CLIs kommen in den Papierkorb.'
            : 'Die Chats gehen aus Nexa; die Unterhaltungen der CLIs bleiben (Einstellungen › Chat).',
          fields: [checklist('Chats', table)],
          submitLabel: 'Löschen',
        },
      }
    }
    const picked = ticked(table, confirmed)
    if (!picked.length) return ok('The user ticked none; nothing was deleted.')
    const result = await this.deps.sessions.remove(picked.map((chat) => chat.id))
    return ok(
      [
        `Deleted ${count(result.removed.length, 'chat', 'chats')}${result.trashed ? `; ${result.trashed} files of the CLIs went to the recycle bin` : ''}.`,
        ...(result.openElsewhere.length ? [`The CLI conversations of ${this.titles(result.openElsewhere)} stayed: they are open outside Nexa.`] : []),
        ...(result.failed ? [`${result.failed} files could not go to the recycle bin${result.error ? `: ${result.error}` : ''}.`] : []),
        ...(result.memoryKept?.length
          ? [`Claude Code's memory of ${result.memoryKept.map((folder) => `\`${folder}\``).join(', ')} stays for chats to come there: no session is left in it, but the folder is still there. files_trash removes it if it is not wanted.`]
          : []),
        ...(picked.length < list.length ? [`The user left ${list.length - picked.length} unticked; they stay.`] : []),
        ...notes,
      ].join('\n'),
    )
  }

  // Moving a project's folder ----------------------------------------------------------------------

  private async relocate(args: Args, own: string | null, confirmed: ManageConfirmed | null): Promise<ManageAnswer> {
    const toRef = str(args, 'to')
    if (!toRef) return fail('project_relocate needs the new place (to).')
    const moveIt = args.moveFolder !== false
    // Spelled as the disk does (Claude Code names its folder after the path as written): a folder that
    // is there already fully, a new one up to the name it gets.
    const wanted = resolve(toRef)
    const to = moveIt ? join(await trueCase(dirname(wanted)), basename(wanted)) : await trueCase(wanted)
    const project = str(args, 'project') ? this.project(str(args, 'project')) : null
    const from = project ? project.path : str(args, 'from') ? resolve(str(args, 'from')) : ''
    if (!from) return fail('Name the project (project) or the folder (from) to move.')
    // Only the case changes (Windows): the same folder, renamed.
    const caseOnly = folderKey(from) === folderKey(to)
    if (from === to) return fail('That is where the folder is.')
    if (!caseOnly && inFolder(to, from)) return fail('The new place lies inside the folder itself.')
    if (moveIt) {
      if (!(await isDirectory(from))) return fail(`There is no folder ${from}. If it is at its new place already, call again with moveFolder: false.`)
      if (!caseOnly && (await exists(to)) && !(await isEmptyDir(to))) return fail(`${to} is there already and not empty. Pick another place, or moveFolder: false if the folder is there already.`)
    } else if (!(await isDirectory(to))) {
      return fail(`There is no folder ${to}; with moveFolder: false the folder has to be there already.`)
    }
    const chats = this.deps.sessions.chatsIn(from)
    const mine = own && chats.includes(own) ? own : null
    const working = chats.filter((id) => id !== mine && this.deps.sessions.isBusy(id))
    const holders = moveIt ? await this.holders(from, chats) : { terminals: [], nexa: [], others: [] }
    const plan = `${await this.planText(from, to, moveIt, chats.length)}${this.holdersText(holders)}`
    if (working.length) {
      return fail(`These chats are working in the folder: ${this.titles(working)}. Wait for them, or pause them with chats_pause (interrupt: true), then call again.\n\nThe plan:\n${plan}`)
    }
    if (args.dryRun === true) {
      return ok(
        `Dry run, nothing changed. The relocation would do this:\n${plan}${mine ? '\n\nThe chat you are in works in the folder: the move would happen after your turn ends.' : ''}`,
      )
    }
    const terminalRows = rows(holders.terminals, (t) => `Terminal von „${this.title(t.sessionId)}“ (PID ${t.pid})`, (t) => t.cwd)
    const processRows = rows(
      holders.nexa,
      (p) => `${p.name} (PID ${p.pid})`,
      (p) => `${p.sessionId ? `unter der CLI von „${this.title(p.sessionId)}“ · ` : ''}${p.path}`,
    )
    if (!confirmed) {
      const fields = [
        ...(terminalRows.length ? [checklist('Terminals in Nexa, die im Ordner laufen: beenden', terminalRows, 'terminals')] : []),
        ...(processRows.length ? [checklist('Von Nexa gestartet (MCP-Server, Befehle), hält den Ordner: beenden', processRows, 'processes')] : []),
      ]
      return {
        confirm: {
          title: project ? `Projekt „${project.name}“ umziehen?` : 'Ordner umziehen?',
          description: `${plan}\n\nGeht ein Schritt schief, baut Nexa alles davor zurück.${mine ? '\n\nDieser Chat arbeitet in dem Ordner: der Umzug läuft, sobald sein Turn endet.' : ''}`,
          ...(fields.length ? { fields } : {}),
          submitLabel: 'Umziehen',
        },
      }
    }
    const ends: Ends = { terminals: ticked(terminalRows, confirmed, 'terminals'), processes: ticked(processRows, confirmed, 'processes') }
    const execute = (caller: string | null) => this.executeRelocation(from, to, moveIt, ends, caller)
    if (mine) {
      this.deps.sessions.afterTurn(mine, 'Projekt umziehen', async () => {
        // Its CLI ended for the move: its MCP servers start anew with the next prompt anyway.
        const result = await execute(null).catch((error: unknown) => `Der Umzug ist fehlgeschlagen: ${message(error)}`)
        await this.deps.sessions.send(mine, { text: `${result}\n\nMach weiter.` })
      })
      return ok(
        'The relocation runs as soon as your turn ends: your own CLI works in the folder and has to end first. End your turn now, in a sentence; the result comes to you as the next prompt.',
      )
    }
    return ok(await execute(own))
  }

  /** The plan in words, as the dry run and the form show it. */
  private async planText(from: string, to: string, moveIt: boolean, chats: number): Promise<string> {
    const cli = await planCliRelocation(this.deps.cliFolders(), from, to)
    const projects = this.deps.projects.list().filter((p) => inFolder(p.path, from)).length
    const sections = this.deps.projects.sections().filter((s) => s.path && inFolder(s.path, from)).length
    const lines = [
      moveIt
        ? `Ordner \`${from}\` → \`${to}\`${driveOf(from) === driveOf(to) ? '' : ' (anderes Laufwerk: wird kopiert, der alte Ordner kommt danach in den Papierkorb)'}`
        : `Pfad \`${from}\` → \`${to}\` (der Ordner ist schon dort)`,
      `Nexa: ${count(projects, 'Projekt', 'Projekte')}${sections ? `, ${count(sections, 'Trenner', 'Trenner')}` : ''}, ${count(chats, 'Chat', 'Chats')}`,
      ...cli.lines,
      'Danach: git worktree repair für die Repos im Ordner und ihre Worktrees, und eine Prüfung der Chats',
    ]
    return [
      ...lines.map((line) => `- ${line}`),
      ...(cli.skipped.length ? ['', 'Bleibt, wie es ist:', ...cli.skipped.map((line) => `- ${line}`)] : []),
      ...(cli.notes.length ? ['', ...cli.notes.map((line) => `- ${line}`)] : []),
    ].join('\n')
  }

  /**
   * What holds `folder` open: Nexa's terminals in it, what Nexa started that holds it (an MCP server
   * running from it, a `!` command), and programs outside of Nexa. The CLIs of the chats in it
   * (`chats`) and what runs under them are left out: they end before the move anyway.
   */
  private async holders(folder: string, chats: readonly string[]): Promise<Holders> {
    const [programs, lockers] = await Promise.all([
      this.deps.programs.list().catch(() => [] as ProgramInfo[]),
      this.deps.lockers(folder).catch(() => [] as FolderLocker[]),
    ])
    const byPid = new Map(programs.map((p) => [p.pid, p]))
    const own = ownProcesses(programs)
    const terminals = this.deps.terminals.processes()
    const runs = this.deps.sessions.runPids()
    const runPids = new Set(runs.map((r) => r.pid))
    const result: Holders = { terminals: terminals.filter((t) => inFolder(t.cwd, folder)), nexa: [], others: [] }
    const held = new Map<number, string>(lockers.map((l) => [l.pid, l.path]))
    for (const p of pickPrograms(programs, { folder, nexaChildren: { except: runPids } })) {
      if (!held.has(p.pid)) held.set(p.pid, p.path && inFolder(p.path, folder) ? p.path : (p.commandLine ?? folder))
    }
    const chain = (pid: number) => {
      const pids: number[] = []
      for (let at = byPid.get(pid), i = 0; at && i < 64; at = at.parentPid !== null ? byPid.get(at.parentPid) : undefined, i++) pids.push(at.pid)
      return pids.length ? pids : [pid]
    }
    for (const [pid, path] of held) {
      if (pid === process.pid || runPids.has(pid)) continue
      const above = chain(pid)
      const terminal = terminals.find((t) => above.includes(t.pid))
      if (terminal) {
        if (!result.terminals.includes(terminal)) result.terminals.push(terminal)
        continue
      }
      const info = byPid.get(pid)
      const name = info?.name ?? lockers.find((l) => l.pid === pid)?.name ?? '?'
      if (!own.has(pid)) {
        result.others.push({ pid, name, path })
        continue
      }
      // Nexa's own processes (windows, GPU): its file trees let go before the move.
      if (info?.path && folderKey(info.path) === folderKey(process.execPath)) continue
      const run = runs.find((r) => above.includes(r.pid))
      if (run && chats.includes(run.sessionId)) continue
      result.nexa.push({ pid, name, path, sessionId: run?.sessionId ?? null })
    }
    return result
  }

  private holdersText(holders: Holders): string {
    const lines = [
      ...holders.terminals.map((t) => `- Terminal von Nexa im Chat „${this.title(t.sessionId)}“ (PID ${t.pid}) in \`${t.cwd}\``),
      ...holders.nexa.map((p) => `- ${p.name} (PID ${p.pid}), von Nexa gestartet${p.sessionId ? ` unter der CLI von „${this.title(p.sessionId)}“ (MCP-Server oder Befehl)` : ''}: \`${p.path}\``),
      ...holders.others.map((p) => `- ${p.name} (PID ${p.pid}) außerhalb von Nexa: \`${p.path}\``),
    ]
    if (!lines.length) return ''
    const hint = [
      ...(holders.terminals.length || holders.nexa.length ? ['Was von Nexa ist, beendet der Umzug, wenn es angehakt bleibt.'] : []),
      ...(holders.others.length ? ['Programme außerhalb von Nexa vorher schließen (programs_close), sonst scheitert der Umzug.'] : []),
    ]
    return `\n\nDen Ordner halten offen:\n${lines.join('\n')}\n${hint.join(' ')}`
  }

  /** The move itself; each step undone again, last first, when a later one fails. `caller`: the chat that asked, still in its turn. */
  private async executeRelocation(from: string, to: string, moveIt: boolean, ends: Ends, caller: string | null): Promise<string> {
    const { sessions, projects } = this.deps
    const caseOnly = folderKey(from) === folderKey(to)
    const working = await sessions.releaseFolder(from)
    if (working.length) throw new Error(`Inzwischen arbeiten Chats in dem Ordner: ${this.titles(working)}.`)
    this.deps.releaseTrees(from)
    const done: string[] = []
    for (const terminal of ends.terminals) {
      this.deps.terminals.kill(terminal.id)
      done.push(`Terminal von „${this.title(terminal.sessionId)}“ (PID ${terminal.pid}) beendet`)
    }
    for (const proc of ends.processes) {
      const result = await this.close(proc.pid, true)
      done.push(result.gone ? `${proc.name} (PID ${proc.pid}) beendet` : `${proc.name} (PID ${proc.pid}) ließ sich nicht beenden: ${result.error}`)
    }
    // Planned anew: what the CLIs have may have changed since the user confirmed.
    const plan = await planCliRelocation(this.deps.cliFolders(), from, to)
    const undo: (() => Promise<void>)[] = []
    try {
      let copied = false
      if (moveIt) {
        const emptyThere = !caseOnly && (await isEmptyDir(to))
        if (emptyThere) await rmdir(to)
        // The outermost folder made for it (mkdir's answer comes as `\\?\C:\…` on Windows).
        let made: string | null = null
        for (let dir = dirname(to); !(await exists(dir)) && dirname(dir) !== dir; dir = dirname(dir)) made = dir
        await mkdir(dirname(to), { recursive: true })
        // Undone, the folders made for it go again, the empty one that was there comes back.
        undo.push(async () => {
          if (made) for (let dir = dirname(to); inFolder(dir, made) && (await isEmptyDir(dir)); dir = dirname(dir)) await rmdir(dir)
          if (emptyThere) await mkdir(to, { recursive: true })
        })
        const folder = await moveFolder(from, to)
        undo.push(() => folder.undo())
        copied = folder.copied
        done.push(`Ordner nach \`${to}\` ${copied ? 'kopiert' : 'verschoben'}`)
      }
      const cli = await plan.apply()
      undo.push(() => cli.undo())
      done.push(...plan.lines)
      const moved = await projects.remapFolders(from, to)
      undo.push(moved.undo)
      const chats = sessions.remapFolders(from, to, plan.movedFile)
      undo.push(async () => chats.undo())
      done.push(`Nexa: ${count(moved.projects.length, 'Projekt', 'Projekte')} und ${count(chats.ids.length, 'Chat', 'Chats')} angepasst`)
      if (copied) {
        await this.deps.trash(from).then(
          () => done.push(`Alter Ordner \`${from}\` im Papierkorb`),
          (error: unknown) => done.push(`Der alte Ordner \`${from}\` blieb (${message(error)}); lösche ihn selbst, wenn die Kopie passt`),
        )
      }
    } catch (error) {
      const failed: string[] = []
      for (const step of undo.reverse()) await step().catch((e: unknown) => failed.push(message(e)))
      const code = (error as NodeJS.ErrnoException).code ?? ''
      const locked = LOCKED.test(code) || LOCKED.test(message(error)) ? await this.lockedText(from) : ''
      throw new Error(`${message(error)}\n${failed.length ? `Nicht alles ließ sich zurückbauen: ${failed.join('; ')}` : 'Alles ist zurückgebaut.'}${locked}`)
    }
    done.push(...(await repairWorktreesAfterMove(to, from)))
    if (plan.skipped.length) done.push(...plan.skipped.map((line) => `Blieb: ${line}`))
    const notes = [...plan.notes]
    // MCP servers ended for the move: a chat gets them back with its CLI's next start.
    for (const id of new Set(ends.processes.flatMap((p) => (p.sessionId ? [p.sessionId] : [])))) {
      if (id === caller) {
        notes.push('Deine MCP-Server aus dem Ordner sind beendet: Ruf nexa_reload auf, dann starten sie aus dem neuen Ordner.')
      } else {
        await sessions.stop(id).catch(() => undefined)
        notes.push(`„${this.title(id)}“ startet seine CLI mit dem nächsten Prompt neu, mit seinen MCP-Servern aus dem neuen Ordner.`)
      }
    }
    const check = await this.checkLines(to, false, true)
    return [
      `Umgezogen:\n${done.map((line) => `- ${line}`).join('\n')}`,
      ...(notes.length ? [notes.map((line) => `- ${line}`).join('\n')] : []),
      `Prüfung:\n${check.join('\n')}`,
      `Zurück geht es mit project_relocate von \`${to}\` nach \`${from}\`${moveIt ? '' : ' und moveFolder: false'}.`,
    ].join('\n\n')
  }

  /** Who holds the folder, for a move that failed on it. */
  private async lockedText(folder: string): Promise<string> {
    const holders = await this.holders(folder, []).catch(() => null)
    const text = holders ? this.holdersText(holders) : ''
    return text
      ? `${text}\nDanach noch einmal versuchen; Terminals und Prozesse von Nexa bietet project_relocate selbst zum Beenden an.`
      : '\n\nWer den Ordner hält, ließ sich nicht feststellen; oft ist es ein Virenscanner oder die Windows-Suche für einen Moment. Versuch es gleich noch einmal.'
  }

  // Checking chats and repositories ----------------------------------------------------------------

  private async check(args: Args): Promise<ManageAnswer> {
    const folder = str(args, 'project') ? this.project(str(args, 'project')).path : str(args, 'folder') ? resolve(str(args, 'folder')) : null
    const lines = await this.checkLines(folder, args.repair === true, args.all !== true)
    return ok(lines.join('\n'))
  }

  /**
   * The check in lines: each chat in `folder` (null: all) whose folder is gone or whose conversation
   * with Claude Code lies elsewhere than where Claude Code looks (`onlyProblems`: only those), with
   * `repair` moved there; then the git repositories there with their state and broken worktrees.
   */
  private async checkLines(folder: string | null, repair: boolean, onlyProblems: boolean): Promise<string[]> {
    const chats = await this.deps.sessions.checkChats(folder ?? undefined, repair)
    const lines: string[] = []
    let fine = 0
    let repaired = 0
    let misplaced = 0
    for (const chat of chats) {
      const issues: string[] = []
      if (!chat.folderExists) issues.push(`sein Ordner \`${chat.folder}\` fehlt`)
      const t = chat.transcript
      let fixed: string | null = null
      if (t && t.found !== undefined) {
        if (!t.found) issues.push(`sein Verlauf von Claude Code fehlt (gesucht: \`${t.expected}\`)`)
        else if (t.repaired) fixed = `sein Verlauf lag in \`${dirname(t.found)}\` und ist jetzt in \`${dirname(t.expected)}\``
        else {
          misplaced++
          issues.push(`sein Verlauf liegt in \`${dirname(t.found)}\` statt in \`${dirname(t.expected)}\`${t.error ? ` (verschieben schlug fehl: ${t.error})` : ''}`)
        }
      }
      if (issues.length) lines.push(`- „${chat.title}“${chat.archived ? ' (archiviert)' : ''}: ${[...issues, ...(fixed ? [fixed] : [])].join('; ')}`)
      else {
        // Counted as it is now: a repaired one fits.
        fine++
        if (fixed) {
          repaired++
          lines.push(`- „${chat.title}“${chat.archived ? ' (archiviert)' : ''}: repariert, ${fixed}`)
        } else if (!onlyProblems) lines.push(`- „${chat.title}“: passt`)
      }
    }
    if (onlyProblems) {
      lines.unshift(`- ${count(fine, 'Chat passt', 'Chats passen')}${repaired ? ` (${repaired} davon eben repariert)` : ''}: Ordner da, Verlauf von Claude Code dort, wo er hingehört`)
    }
    if (misplaced && !repair) lines.push('- project_check mit repair: true holt die Verläufe dorthin, wo Claude Code sie sucht.')
    lines.push(...(await this.repoLines(folder, chats.map((chat) => chat.folder), onlyProblems)))
    return lines
  }

  /**
   * The git repositories of the check: those in `folder` (all projects' without), repositories in a
   * repository's folder too, the repository each chat works in (`chatFolders`), and the worktrees of
   * them all, also those elsewhere. `onlyProblems`: each that git can't read or whose worktrees it
   * can't find, and the changes of all of them in a line.
   */
  private async repoLines(folder: string | null, chatFolders: readonly string[], onlyProblems: boolean): Promise<string[]> {
    const MAX = 100
    const repos = new Map<string, string>()
    /** In the order they were found; the worktrees each names join at the end while it runs. */
    const queue: string[] = []
    const add = (path: string) => {
      if (repos.size >= MAX || repos.has(folderKey(path))) return
      repos.set(folderKey(path), path)
      queue.push(path)
    }
    const roots = folder ? [folder] : [...new Set(this.deps.projects.list().map((p) => p.path))]
    for (const root of roots) {
      if (repos.size >= MAX) break
      if (!(await isDirectory(root))) continue
      for (const repo of await findRepos(root, folder ? 4 : 1, true)) add(repo.path)
    }
    for (const cwd of new Set(chatFolders.map(folderKey))) {
      const repo = await repoOf(cwd)
      if (repo) add(repo.path)
    }
    const lines: string[] = []
    const changed: string[] = []
    for (const repo of queue) {
      const status = await repoStatus(repo)
      for (const worktree of status.worktrees) if (await isDirectory(worktree)) add(worktree)
      if (status.changes) changed.push(`\`${repo}\` (${status.changes})`)
      if (!onlyProblems || status.error !== undefined || status.broken.length) lines.push(`- Repo \`${repo}\`: ${repoStateText(status)}`)
    }
    if (onlyProblems && queue.length) {
      lines.push(
        `- ${count(queue.length, 'Repo', 'Repos')} geprüft (mit Worktrees und Repos in Repos)${changed.length ? `; mit Änderungen, die noch nicht committet sind: ${changed.join(', ')}` : ', alle ohne offene Änderungen'}`,
      )
    }
    if (repos.size >= MAX) lines.push(`- Nur die ersten ${MAX} Repos geprüft; mit project oder folder gezielter prüfen.`)
    return lines
  }

  // Pausing the other chats ------------------------------------------------------------------------

  /** Who holds a pause: the chat here, or one of another device under a key of its own. */
  private holder(caller: ManageCaller | null): { by: string; title?: string } | null {
    if (!caller) return null
    return caller.device ? { by: `device:${caller.device.id}:${caller.sessionId}`, title: `${caller.device.name} › ${caller.title}` } : { by: caller.sessionId }
  }

  private async pause(args: Args, caller: ManageCaller | null): Promise<ManageAnswer> {
    const holder = this.holder(caller)
    if (!holder) return fail('This connection belongs to no chat, so there is nobody to hold the pause.')
    const result = await this.deps.sessions.pauseOthers(holder.by, args.interrupt === true, holder.title)
    const ends = caller?.device ? 'chats_resume ends it, else it ends after 60 minutes' : 'It ends with chats_resume, when your turn ends, or after 60 minutes'
    return ok(
      [
        `Paused: ${count(result.stopped.length, 'CLI ended', 'CLIs ended')}${result.interrupted.length ? `, ${count(result.interrupted.length, 'chat', 'chats')} cut off in its turn (${this.titles(result.interrupted)}; they go on afterwards)` : ''}. No other chat starts its CLI meanwhile.`,
        ...(result.working.length ? [`Still working: ${this.titles(result.working)}. Wait for them, or call again with interrupt: true.`] : []),
        `${ends}.`,
      ].join('\n'),
    )
  }

  private async resume(caller: ManageCaller | null): Promise<ManageAnswer> {
    const holder = this.holder(caller)
    if (!holder) return fail('This connection belongs to no chat.')
    const result = await this.deps.sessions.resumeOthers(holder.by)
    if (!result) return ok('There is no pause of yours to end.')
    return ok(`The chats may start again.${result.continued.length ? ` Going on where they were cut off: ${this.titles(result.continued)}.` : ''}`)
  }

  // Files and programs ---------------------------------------------------------------------------

  private async filesTrash(args: Args, confirmed: ManageConfirmed | null): Promise<ManageAnswer> {
    const paths = strings(args, 'paths').map((path) => resolve(path))
    if (!paths.length) return fail('files_trash needs the paths.')
    const found: { path: string; dir: boolean; size: number }[] = []
    const notes: string[] = []
    for (const path of paths) {
      const info = await stat(path).catch(() => null)
      if (!info) notes.push(`${path}: not there`)
      else if (parse(path).root === path || folderKey(path) === folderKey(dirname(path))) notes.push(`${path}: a whole drive doesn't go to the recycle bin`)
      else if (this.deps.projects.list().some((p) => inFolder(p.path, path))) notes.push(`${path}: a project of Nexa is in it; remove the project first (project_remove)`)
      else found.push({ path, dir: info.isDirectory(), size: info.size })
    }
    if (!found.length) return fail(['Nothing to put in the recycle bin.', ...notes].join('\n'))
    const table = rows(found, (f) => f.path, (f) => (f.dir ? 'Ordner' : `${Math.max(1, Math.round(f.size / 1024))} KB`))
    if (!confirmed) {
      return {
        confirm: {
          title: `${count(found.length, 'Eintrag', 'Einträge')} in den Papierkorb?`,
          description: 'Was du abgehakt lässt, kommt in den Papierkorb; von dort lässt es sich wiederherstellen.',
          fields: [checklist('Dateien und Ordner', table)],
          submitLabel: 'In den Papierkorb',
        },
      }
    }
    const picked = ticked(table, confirmed)
    const trashed: string[] = []
    for (const entry of picked) {
      await this.deps.trash(entry.path).then(
        () => trashed.push(entry.path),
        (error: unknown) => notes.push(`${entry.path}: ${message(error)}`),
      )
    }
    return ok(
      [
        `In the recycle bin: ${trashed.length} of ${found.length}.`,
        ...(picked.length < found.length ? [`The user left ${found.length - picked.length} unticked; they stay.`] : []),
        ...notes,
      ].join('\n'),
    )
  }

  private async programsClose(args: Args, confirmed: ManageConfirmed | null): Promise<ManageAnswer> {
    const names = strings(args, 'names')
    const pids = Array.isArray(args.pids) ? args.pids.filter((n): n is number => Number.isSafeInteger(n)) : []
    const folder = str(args, 'folder') ? resolve(str(args, 'folder')) : undefined
    if (!names.length && !pids.length && !folder) return fail('Name the programs (names, pids) or the folder they hold (folder).')
    const [programs, holders] = await Promise.all([this.deps.programs.list(), folder ? this.deps.lockers(folder).catch(() => [] as FolderLocker[]) : Promise.resolve([])])
    const runs = this.deps.sessions.runPids()
    // Nexa's terminals and what its CLIs started may go too; the CLIs themselves end with chats_pause.
    const found = pickPrograms(programs, { names, pids, folder, holders: holders.map((h) => h.pid), nexaChildren: { except: new Set(runs.map((r) => r.pid)) } })
    if (!found.length) return ok('No program fits (Nexa itself and the CLIs of its chats are left out: chats_pause ends those).')
    const own = ownProcesses(programs)
    const byPid = new Map(programs.map((p) => [p.pid, p]))
    const terminals = this.deps.terminals.processes()
    /** Who in Nexa started it: a terminal of a chat, or a chat's CLI. */
    const startedBy = (pid: number): string => {
      if (!own.has(pid)) return ''
      for (let at = byPid.get(pid), i = 0; at && i < 64; at = at.parentPid !== null ? byPid.get(at.parentPid) : undefined, i++) {
        const terminal = terminals.find((t) => t.pid === at!.pid)
        if (terminal) return `von Nexa: im Terminal von „${this.title(terminal.sessionId)}“ · `
        const run = runs.find((r) => r.pid === at!.pid)
        if (run) return `von Nexa: unter der CLI von „${this.title(run.sessionId)}“ · `
      }
      return 'von Nexa gestartet · '
    }
    const table = rows(
      found,
      (p) => `${p.name} (PID ${p.pid})`,
      (p) => `${startedBy(p.pid)}${holders.find((h) => h.pid === p.pid)?.path ?? p.commandLine ?? p.path ?? ''}`.slice(0, 300),
    )
    const force = args.force === true
    if (!confirmed) {
      return {
        confirm: {
          title: `${count(found.length, 'Programm', 'Programme')} schließen?`,
          description: force
            ? 'Die abgehakten Programme werden **sofort beendet**, samt allem, was sie gestartet haben. Was nicht gespeichert ist, geht verloren.'
            : 'Die abgehakten Programme werden gebeten, sich zu schließen, wie beim Schließen ihres Fensters.',
          fields: [checklist('Programme', table)],
          submitLabel: 'Schließen',
        },
      }
    }
    const picked = parentsFirst(ticked(table, confirmed), programs)
    const closed: string[] = []
    const asked: string[] = []
    const notes: string[] = []
    for (const program of picked) {
      const label = `${program.name} (${program.pid})`
      const result = await this.close(program.pid, force)
      if (!result.gone) notes.push(`${label}: ${result.error}${/forcefully|erzwungen/i.test(result.error) ? ' (force: true ends it)' : ''}`)
      else if (result.along) closed.push(`${label}, with the program it ran under`)
      else (force || !this.deps.programs.running(program.pid) ? closed : asked).push(label)
      if (result.gone && result.note) notes.push(`${label}: ${result.note}`)
    }
    return ok(
      [
        `Ended: ${closed.join(', ') || 'none'}.`,
        ...(asked.length ? [`Asked to close, still running for now: ${asked.join(', ')}. A program may ask to save first or keep running; check, and call again with force: true if one has to go.`] : []),
        ...(picked.length < found.length ? [`The user left ${found.length - picked.length} unticked.`] : []),
        ...notes,
      ].join('\n'),
    )
  }

  /**
   * Closes a program and says whether it is gone. taskkill fails for a child it can't end even when
   * that ends with its parent anyway, and for a program without a window unless forced, though it may
   * have ended meanwhile: so a failure counts only while the program still runs a moment later.
   */
  private async close(pid: number, force: boolean): Promise<Closed> {
    const { programs } = this.deps
    if (!programs.running(pid)) return { gone: true, along: true }
    try {
      await programs.close(pid, force)
    } catch (error) {
      for (let i = 0; i < 10 && programs.running(pid); i++) await pause(200)
      if (programs.running(pid)) return { gone: false, error: message(error) }
      return { gone: true, ...(force ? { note: `ended; taskkill also said: ${message(error).split('\n')[0]}` } : {}) }
    }
    if (force) for (let i = 0; i < 10 && programs.running(pid); i++) await pause(200)
    return { gone: true }
  }
}
