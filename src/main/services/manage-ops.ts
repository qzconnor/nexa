import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, rmdir, stat } from 'node:fs/promises'
import { dirname, join, parse, resolve } from 'node:path'
import { promisify } from 'node:util'
import { folderKey, inFolder, movedPath } from '@shared/folders'
import type { ManageAnswer, ManageCaller, ManageConfirmed } from '@shared/manage'
import { DEFAULT_SECTION_ID, sectionIdOf } from '@shared/sections'
import type { AppSettings, Project, ProjectSection, SessionMeta, SessionMoveInput, SessionRemoveResult } from '@shared/types'
import { moveFolder, planCliRelocation, type CliFolders } from '../accounts/project-relocate'
import type { ProgramInfo } from '../lib/programs'
import { pickPrograms } from '../lib/programs'
import { checklistField } from '../mcp/ask-tool'
import { nameKey, resolveChat } from '../mcp/chat-tools'
import type { PeerChat } from './session-service'

const run = promisify(execFile)

/**
 * What Nexa's manage tools do on this device (main/mcp/manage-tools.ts decides where a call goes and
 * asks the user). Each answers in words for the agent, or with what the user has to confirm first:
 * the second call, with the user's answer, acts. Projects, separators and chats change as they do in
 * the sidebar; moving a project's folder takes the CLIs' files along (accounts/project-relocate.ts).
 */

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
  }
  settings: { get(): AppSettings; update(patch: { defaults: { projectId: string } }): Promise<unknown> }
  /** The config folders of the CLIs' accounts, whose files a folder that moves takes along. */
  cliFolders(): CliFolders
  trash(path: string): Promise<void>
  /** The file trees let go of a folder about to move (FileTreeService.release). */
  releaseTrees(folder: string): void
  programs: { list(): Promise<ProgramInfo[]>; close(pid: number, force: boolean): Promise<void> }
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

/** The rows the user left ticked in the confirmed form. */
function ticked<T>(list: readonly Row<T>[], confirmed: ManageConfirmed): T[] {
  const values = Array.isArray(confirmed.items) ? new Set(confirmed.items.filter((v): v is string => typeof v === 'string')) : new Set<string>()
  return list.filter((row) => values.has(row.value)).map((row) => row.item)
}

function checklist<T>(label: string, list: readonly Row<T>[]) {
  return checklistField('items', { label, items: list.map((row) => ({ value: row.value, detail: row.detail })) })
}

/** The repositories' worktrees elsewhere know their main folder by its path, and it theirs: `git worktree repair` mends both. */
async function repairWorktrees(repo: string, from: string, to: string): Promise<string | null> {
  const dir = join(repo, '.git', 'worktrees')
  const names = await readdir(dir).catch(() => null)
  if (!names?.length) return null
  const paths: string[] = []
  for (const name of names) {
    const gitdir = await readFile(join(dir, name, 'gitdir'), 'utf8').catch(() => null)
    if (!gitdir) continue
    const worktree = gitdir.trim().replace(/[\\/]\.git$/, '')
    paths.push(movedPath(worktree, from, to) ?? worktree)
  }
  try {
    await run('git', ['-C', repo, 'worktree', 'repair', ...paths], { timeout: 30_000, windowsHide: true })
    return `git worktree repair in \`${repo}\`: ${count(paths.length, 'Worktree', 'Worktrees')}`
  } catch (error) {
    return `git worktree repair in \`${repo}\` schlug fehl: ${message(error)}`
  }
}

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
    for (const section of sections) {
      const own = all.filter((p) => sectionIdOf(p, sections) === section.id)
      if (!own.length && section.id === DEFAULT_SECTION_ID && sections.length > 1) continue
      lines.push('', `Separator "${section.name}" (id ${section.id}${section.path ? `, folder ${section.path}` : ''}):`)
      if (!own.length) lines.push('- no projects')
      for (const p of own) {
        const n = counts.get(p.id) ?? { all: 0, archived: 0 }
        lines.push(`- "${p.name}": ${p.path} (id ${p.id}), ${n.all} chats${n.archived ? ` (${n.archived} archived)` : ''}${fallback?.id === p.id ? ', default' : ''}`)
      }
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
    return ok(
      `${before ? 'The project existed already' : 'Created the project'} "${project.name}" for ${project.path} (id ${project.id})${section ? ` under "${section.name}"` : ''}${args.default === true ? '; new chats go into it from now on' : ''}.`,
    )
  }

  private async projectUpdate(args: Args): Promise<ManageAnswer> {
    const project = this.project(str(args, 'project'))
    if (str(args, 'path')) {
      return fail('project_update does not change the folder: project_relocate does, with moveFolder: false when the folder is at its new place already.')
    }
    // The name the agent knows it by, also once it's renamed.
    const name = project.name
    const done: string[] = []
    if (str(args, 'name')) {
      await this.deps.projects.update(project.id, { name: str(args, 'name') })
      done.push(`renamed to "${str(args, 'name')}"`)
    }
    if (str(args, 'section')) {
      const section = this.section(str(args, 'section'))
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
    if (!done.length) return fail('Nothing to change: give name, section or default.')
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
    if (path && !(await isDirectory(resolve(path)))) return fail(`There is no folder ${path}.`)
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
    const folder = str(args, 'folder') ? resolve(str(args, 'folder')) : ''
    if (!projectRef && !folder) return fail('chat_move needs the project or the folder to move the chats to.')
    const project = projectRef ? this.project(projectRef) : null
    if (folder && !(await isDirectory(folder))) return fail(`There is no folder ${folder}.`)
    if (project && folder && !inFolder(folder, project.path)) return fail(`${folder} doesn't lie in the project "${project.name}" (${project.path}).`)
    const target: SessionMoveInput = project ? { projectId: project.id, ...(folder ? { cwd: folder } : {}) } : { folder }
    const after = folder || project!.path
    const { chats, errors } = this.chats(strings(args, 'chats'), own)
    const lines = errors.map((e) => `- ${e}`)
    for (const chat of chats) {
      const sameFolder = folderKey(chat.folder) === folderKey(after)
      try {
        if (chat.id === own && !sameFolder) {
          // Its own CLI works in the folder it leaves: after the turn, once that has ended.
          this.deps.sessions.afterTurn(own, `„${chat.title}“ verschieben`, async () => void (await this.deps.sessions.move(own, target)))
          lines.push(`- "${chat.title}" (this chat): moves to ${after} as soon as your turn ends`)
          continue
        }
        if (this.deps.sessions.isBusy(chat.id) && !sameFolder) {
          lines.push(`- "${chat.title}": not moved, it is working; wait for it or pause it (chats_pause with interrupt: true)`)
          continue
        }
        const meta = await this.deps.sessions.move(chat.id, target, { whileWorking: sameFolder })
        const now = this.deps.projects.get(meta.projectId)
        lines.push(`- "${chat.title}": now in "${now?.name ?? '?'}"${meta.cwd ? `, folder ${meta.cwd}` : ''}`)
      } catch (error) {
        lines.push(`- "${chat.title}": ${message(error)}`)
      }
    }
    return ok(lines.join('\n'))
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
        ...(picked.length < list.length ? [`The user left ${list.length - picked.length} unticked; they stay.`] : []),
        ...notes,
      ].join('\n'),
    )
  }

  // Moving a project's folder ----------------------------------------------------------------------

  private async relocate(args: Args, own: string | null, confirmed: ManageConfirmed | null): Promise<ManageAnswer> {
    const toRef = str(args, 'to')
    if (!toRef) return fail('project_relocate needs the new place (to).')
    const to = resolve(toRef)
    const project = str(args, 'project') ? this.project(str(args, 'project')) : null
    const from = project ? project.path : str(args, 'from') ? resolve(str(args, 'from')) : ''
    if (!from) return fail('Name the project (project) or the folder (from) to move.')
    const moveIt = args.moveFolder !== false
    if (folderKey(from) === folderKey(to)) return fail('That is where the folder is.')
    if (inFolder(to, from)) return fail('The new place lies inside the folder itself.')
    if (moveIt) {
      if (!(await isDirectory(from))) return fail(`There is no folder ${from}. If it is at its new place already, call again with moveFolder: false.`)
      if ((await exists(to)) && !(await isEmptyDir(to))) return fail(`${to} is there already and not empty. Pick another place, or moveFolder: false if the folder is there already.`)
    } else if (!(await isDirectory(to))) {
      return fail(`There is no folder ${to}; with moveFolder: false the folder has to be there already.`)
    }
    const chats = this.deps.sessions.chatsIn(from)
    const mine = own && chats.includes(own) ? own : null
    const working = chats.filter((id) => id !== mine && this.deps.sessions.isBusy(id))
    const plan = await this.planText(from, to, moveIt, chats.length)
    if (working.length) {
      return fail(`These chats are working in the folder: ${this.titles(working)}. Wait for them, or pause them with chats_pause (interrupt: true), then call again.\n\nThe plan:\n${plan}`)
    }
    if (args.dryRun === true) {
      return ok(
        `Dry run, nothing changed. The relocation would do this:\n${plan}${mine ? '\n\nThe chat you are in works in the folder: the move would happen after your turn ends.' : ''}`,
      )
    }
    if (!confirmed) {
      return {
        confirm: {
          title: project ? `Projekt „${project.name}“ umziehen?` : 'Ordner umziehen?',
          description: `${plan}\n\nGeht ein Schritt schief, baut Nexa alles davor zurück.${mine ? '\n\nDieser Chat arbeitet in dem Ordner: der Umzug läuft, sobald sein Turn endet.' : ''}`,
          submitLabel: 'Umziehen',
        },
      }
    }
    const execute = () => this.executeRelocation(from, to, moveIt)
    if (mine) {
      this.deps.sessions.afterTurn(mine, 'Projekt umziehen', async () => {
        const result = await execute().catch((error: unknown) => `Der Umzug ist fehlgeschlagen: ${message(error)}`)
        await this.deps.sessions.send(mine, { text: `${result}\n\nMach weiter.` })
      })
      return ok(
        'The relocation runs as soon as your turn ends: your own CLI works in the folder and has to end first. End your turn now, in a sentence; the result comes to you as the next prompt.',
      )
    }
    return ok(await execute())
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
    ]
    return [...lines.map((line) => `- ${line}`), ...(cli.skipped.length ? ['', 'Bleibt, wie es ist:', ...cli.skipped.map((line) => `- ${line}`)] : [])].join('\n')
  }

  /** The move itself; each step undone again, last first, when a later one fails. */
  private async executeRelocation(from: string, to: string, moveIt: boolean): Promise<string> {
    const { sessions, projects } = this.deps
    const working = await sessions.releaseFolder(from)
    if (working.length) throw new Error(`Inzwischen arbeiten Chats in dem Ordner: ${this.titles(working)}.`)
    this.deps.releaseTrees(from)
    // Planned anew: what the CLIs have may have changed since the user confirmed.
    const plan = await planCliRelocation(this.deps.cliFolders(), from, to)
    const undo: (() => Promise<void>)[] = []
    const done: string[] = []
    try {
      let copied = false
      if (moveIt) {
        if (await isEmptyDir(to)) await rmdir(to)
        await mkdir(dirname(to), { recursive: true })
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
      for (const id of moved.projects) {
        const path = projects.get(id)?.path
        const note = path ? await repairWorktrees(path, from, to) : null
        if (note) done.push(note)
      }
      if (copied) {
        await this.deps.trash(from).then(
          () => done.push(`Alter Ordner \`${from}\` im Papierkorb`),
          (error: unknown) => done.push(`Der alte Ordner \`${from}\` blieb (${message(error)}); lösche ihn selbst, wenn die Kopie passt`),
        )
      }
    } catch (error) {
      const failed: string[] = []
      for (const step of undo.reverse()) await step().catch((e: unknown) => failed.push(message(e)))
      throw new Error(`${message(error)}\n${failed.length ? `Nicht alles ließ sich zurückbauen: ${failed.join('; ')}` : 'Alles ist zurückgebaut.'}`)
    }
    if (plan.skipped.length) done.push(...plan.skipped.map((line) => `Blieb: ${line}`))
    return `Umgezogen:\n${done.map((line) => `- ${line}`).join('\n')}\n\nZurück geht es mit project_relocate von \`${to}\` nach \`${from}\`${moveIt ? '' : ' und moveFolder: false'}.`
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
    const found = pickPrograms(await this.deps.programs.list(), { names, pids, folder })
    if (!found.length) return ok('No program fits (Nexa and what it started are left out: chats_pause ends those).')
    const table = rows(
      found,
      (p) => `${p.name} (PID ${p.pid})`,
      (p) => (p.commandLine ?? p.path ?? '').slice(0, 300),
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
    const picked = ticked(table, confirmed)
    const closed: string[] = []
    const notes: string[] = []
    for (const program of picked) {
      await this.deps.programs.close(program.pid, force).then(
        () => closed.push(`${program.name} (${program.pid})`),
        (error: unknown) => notes.push(`${program.name} (${program.pid}): ${message(error)}`),
      )
    }
    return ok(
      [
        `${force ? 'Ended' : 'Asked to close'}: ${closed.join(', ') || 'none'}.`,
        ...(force ? [] : ['A program may ask to save first or keep running; check, and call again with force: true if one has to go.']),
        ...(picked.length < found.length ? [`The user left ${found.length - picked.length} unticked.`] : []),
        ...notes,
      ].join('\n'),
    )
  }
}
