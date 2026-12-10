import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { inFolder, innermostFolder, movedPath, pathSegments } from '@shared/folders'
import type { ProjectCreateInput, SectionCreateInput, SectionUpdateInput } from '@shared/ipc'
import {
  applyLayout,
  DEFAULT_SECTION_ID,
  DEFAULT_SECTION_NAME,
  layoutOf,
  moveProject,
  sectionForPath,
  sectionIdOf,
  type SectionLayout,
} from '@shared/sections'
import type { ProviderId } from '@shared/chat'
import type { FolderPromptInfo, Project, ProjectSection, PromptTarget, StartCommand } from '@shared/types'
import { baseName } from '@shared/utils'
import { readJsonGuardedSync, writeJsonAtomic } from '../lib/json-file'
import { TypedEmitter } from '../lib/typed-emitter'
import { type FolderPrompt, PROMPT_FILE, readFolderPrompt, writeFolderPrompt } from './folder-prompts'

interface Saved {
  version?: number
  projects?: (Project & { pinned?: boolean })[]
  sections?: ProjectSection[]
}

export interface ProjectCreateOptions {
  /** The last activity of a project taken over from elsewhere; a new one counts as active now. */
  at?: number
  collapsed?: boolean
  /** Last under its separator instead of first (the importer adds projects by their activity). */
  end?: boolean
}

/**
 * Folders the agents work in; every session belongs to one. They stand under separators (sections) in
 * the order the user arranged them by drag and drop (projects.json in the app's data).
 */
export class ProjectService extends TypedEmitter<{ changed: [Project[]]; sections: [ProjectSection[]] }> {
  private readonly file: string
  private projects: Project[]
  private sectionList: ProjectSection[]

  constructor(dataDir: string) {
    super()
    this.file = join(dataDir, 'projects.json')
    const saved = readJsonGuardedSync<Saved>(this.file)
    const projects = Array.isArray(saved?.projects) ? saved.projects : []
    // Until version 2 the sidebar ordered by itself (pinned first, then the latest): that order is the user's now.
    if ((saved?.version ?? 1) < 2) projects.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
    this.projects = projects.map(({ pinned: _pinned, ...project }) => project)
    const sections = Array.isArray(saved?.sections) ? saved.sections.filter((s) => typeof s?.id === 'string' && typeof s.name === 'string') : []
    if (!sections.some((s) => s.id === DEFAULT_SECTION_ID)) sections.unshift({ id: DEFAULT_SECTION_ID, name: DEFAULT_SECTION_NAME })
    this.sectionList = sections
  }

  /** The projects in the sidebar's order: by separator, then as the user arranged them. */
  list(): Project[] {
    const rank = new Map(this.sectionList.map((s, i) => [s.id, i]))
    const of = (p: Project) => rank.get(sectionIdOf(p, this.sectionList)) ?? 0
    return [...this.projects].sort((a, b) => of(a) - of(b))
  }

  get(id: string): Project | undefined {
    return this.projects.find((p) => p.id === id)
  }

  /** The project of a folder, if there is one (case-insensitive on Windows). */
  byPath(path: string): Project | undefined {
    const key = folderKey(path)
    return this.projects.find((p) => folderKey(p.path) === key)
  }

  /** The project a folder lies in (or is), the innermost one when projects nest. */
  containing(path: string): Project | undefined {
    return this.projects.filter((p) => inFolder(path, p.path)).sort((a, b) => b.path.length - a.path.length)[0]
  }

  async create(input: ProjectCreateInput, options: ProjectCreateOptions = {}): Promise<Project> {
    const path = resolve(input.path)
    const existing = this.byPath(path)
    if (existing) {
      if (options.at !== undefined && options.at > existing.updatedAt) {
        existing.updatedAt = options.at
        await this.save()
      }
      return existing
    }
    if (!existsSync(path)) {
      if (!input.create) throw new Error(`Den Ordner „${path}“ gibt es nicht.`)
      await mkdir(path, { recursive: true })
    } else if (!statSync(path).isDirectory()) {
      throw new Error(`„${path}“ ist kein Ordner.`)
    }
    const now = Date.now()
    const sectionId = input.sectionId && this.section(input.sectionId) ? input.sectionId : this.sectionForNew(path)
    const project: Project = {
      id: randomUUID(),
      name: input.name?.trim() || baseName(path),
      path,
      createdAt: now,
      updatedAt: options.at ?? now,
      ...(options.collapsed ? { collapsed: true } : {}),
      ...(sectionId !== DEFAULT_SECTION_ID ? { sectionId } : {}),
    }
    // The order counts only within a separator: first in the list is first under its separator.
    if (options.end) this.projects.push(project)
    else this.projects.unshift(project)
    await this.save()
    return project
  }

  /**
   * The separator a new project in `path` comes under: that of the project whose folder it lies in, so
   * it shows as its subproject, unless a separator stands for a folder closer to it; else the innermost
   * separator of a folder it lies in (shared/sections.ts).
   */
  private sectionForNew(path: string): string {
    const parent = this.containing(path)
    const folder = innermostFolder(path, this.sectionList.filter((s) => s.path), (s) => s.path!)
    const depth = (p: string) => pathSegments(folderKey(p)).length
    if (parent && (!folder || depth(parent.path) > depth(folder.path!))) return sectionIdOf(parent, this.sectionList)
    return sectionForPath(path, this.sectionList)
  }

  async update(id: string, patch: Partial<Pick<Project, 'name' | 'collapsed'>>): Promise<Project> {
    const project = this.get(id)
    if (!project) throw new Error('Das Projekt gibt es nicht mehr.')
    if (patch.name !== undefined && patch.name.trim()) project.name = patch.name.trim()
    if (patch.collapsed !== undefined) project.collapsed = patch.collapsed
    await this.save()
    return project
  }

  /** Switches an MCP server of a CLI on or off for the project's chats. */
  async setMcpEnabled(id: string, provider: ProviderId, name: string, enabled: boolean): Promise<Project> {
    const project = this.get(id)
    if (!project) throw new Error('Das Projekt gibt es nicht mehr.')
    const off = new Set(project.mcpOff?.[provider] ?? [])
    if (enabled) off.delete(name)
    else off.add(name)
    const mcpOff = { ...project.mcpOff, [provider]: [...off].sort() }
    if (!off.size) delete mcpOff[provider]
    if (Object.keys(mcpOff).length) project.mcpOff = mcpOff
    else delete project.mcpOff
    await this.save()
    return project
  }

  /** Replaces the project's start commands (checked by `parseStartCommands`). */
  async setStartCommands(id: string, commands: StartCommand[]): Promise<Project> {
    const project = this.get(id)
    if (!project) throw new Error('Das Projekt gibt es nicht mehr.')
    if (commands.length) project.startCommands = commands
    else delete project.startCommands
    await this.save()
    return project
  }

  async touch(id: string): Promise<void> {
    const project = this.get(id)
    if (!project) return
    project.updatedAt = Date.now()
    await this.save()
  }

  async remove(id: string): Promise<void> {
    this.projects = this.projects.filter((p) => p.id !== id)
    await this.save()
  }

  // Prompts of projects and separators -----------------------------------------------------------

  /**
   * The folders whose prompt a chat of the project gets, the outermost first: the separators for a
   * folder it lies in (a workspace in a workspace, too), then the project. Only folders Nexa knows:
   * a `prompts.md` that comes with a cloned repository in a subfolder stays out.
   */
  promptFolders(projectId: string): { name: string; path: string }[] {
    const project = this.get(projectId)
    if (!project) return []
    const sections = this.sectionList
      .filter((s): s is ProjectSection & { path: string } => !!s.path && inFolder(project.path, s.path))
      .sort((a, b) => folderKey(a.path).length - folderKey(b.path).length)
      .map((s) => ({ name: s.name, path: s.path }))
    const own = sections.some((s) => folderKey(s.path) === folderKey(project.path))
    return own ? sections : [...sections, { name: project.name, path: project.path }]
  }

  /** The prompts of a project's chats, read as a CLI starts: a change counts from its next start. */
  async promptsFor(projectId: string): Promise<FolderPrompt[]> {
    const folders = this.promptFolders(projectId)
    return Promise.all(folders.map(async (f) => ({ ...f, text: await readFolderPrompt(f.path) })))
  }

  /** The folder of a project or a separator with one, whose prompt it is. */
  promptTarget(target: PromptTarget): { name: string; path: string } {
    const owner = target.kind === 'project' ? this.get(target.id) : this.section(target.id)
    if (!owner?.path) throw new Error(target.kind === 'project' ? 'Das Projekt gibt es nicht mehr.' : 'Dieser Trenner steht für keinen Ordner.')
    return { name: owner.name, path: owner.path }
  }

  async readPrompt(target: PromptTarget): Promise<FolderPromptInfo> {
    const { name, path } = this.promptTarget(target)
    // The folders around it whose prompts come first.
    const outer =
      target.kind === 'project'
        ? this.promptFolders(target.id).filter((f) => folderKey(f.path) !== folderKey(path))
        : this.sectionList.filter((s) => s.path && s.id !== target.id && inFolder(path, s.path)).map((s) => ({ name: s.name, path: s.path! }))
    return { name, path, file: PROMPT_FILE, text: await readFolderPrompt(path), outer: outer.map((f) => f.name) }
  }

  async writePrompt(target: PromptTarget, text: string): Promise<void> {
    await writeFolderPrompt(this.promptTarget(target).path, text)
  }

  // Separators ---------------------------------------------------------------------------------

  sections(): ProjectSection[] {
    return [...this.sectionList]
  }

  section(id: string): ProjectSection | undefined {
    return this.sectionList.find((s) => s.id === id)
  }

  /** The separator of a folder, if one stands for it. */
  sectionByPath(path: string): ProjectSection | undefined {
    const key = folderKey(path)
    return this.sectionList.find((s) => s.path && folderKey(s.path) === key)
  }

  /** A new separator after `after` (else last); for a folder that has one already, that one. */
  async createSection(input: SectionCreateInput): Promise<ProjectSection> {
    const path = input.path ? resolve(input.path) : undefined
    const existing = path ? this.sectionByPath(path) : undefined
    if (existing) return existing
    const section: ProjectSection = {
      id: randomUUID(),
      name: input.name?.trim() || (path ? baseName(path) : '') || 'Neuer Trenner',
      ...(path ? { path } : {}),
    }
    const after = input.after ? this.sectionList.findIndex((s) => s.id === input.after) : -1
    this.sectionList.splice(after >= 0 ? after + 1 : this.sectionList.length, 0, section)
    await this.save()
    return section
  }

  /** `path`: the folder it stands for from now on; null: none any more. */
  async updateSection(id: string, patch: SectionUpdateInput & { path?: string | null }): Promise<ProjectSection> {
    const section = this.section(id)
    if (!section) throw new Error('Den Trenner gibt es nicht mehr.')
    if (patch.path !== undefined && id === DEFAULT_SECTION_ID) throw new Error(`„${DEFAULT_SECTION_NAME}“ steht für keinen Ordner.`)
    if (patch.path) {
      const path = resolve(patch.path)
      const other = this.sectionByPath(path)
      if (other && other.id !== id) throw new Error(`Für „${path}“ gibt es schon den Trenner „${other.name}“.`)
      section.path = path
    } else if (patch.path === null) {
      delete section.path
    }
    if (patch.name !== undefined && patch.name.trim()) section.name = patch.name.trim()
    if (patch.collapsed !== undefined) section.collapsed = patch.collapsed
    await this.save()
    return section
  }

  /**
   * After the folder `from` moved to `to`: projects and separators in it have their folders as they are
   * now. Returns which projects changed and how to put them back.
   */
  async remapFolders(from: string, to: string): Promise<{ projects: string[]; undo: () => Promise<void> }> {
    const before = new Map<string, string>()
    for (const owner of [...this.projects, ...this.sectionList]) {
      const moved = owner.path ? movedPath(owner.path, from, to) : null
      if (!moved) continue
      before.set(owner.id, owner.path!)
      owner.path = moved
    }
    if (before.size) await this.save()
    return {
      projects: this.projects.filter((p) => before.has(p.id)).map((p) => p.id),
      undo: async () => {
        for (const owner of [...this.projects, ...this.sectionList]) {
          const old = before.get(owner.id)
          if (old) owner.path = old
        }
        if (before.size) await this.save()
      },
    }
  }

  /** Removes a separator; its projects go to the default one, after those there. */
  async removeSection(id: string): Promise<void> {
    if (id === DEFAULT_SECTION_ID) throw new Error(`„${DEFAULT_SECTION_NAME}“ bleibt immer da.`)
    if (!this.section(id)) return
    const moved = this.projects.filter((p) => p.sectionId === id)
    for (const project of moved) delete project.sectionId
    this.projects = [...this.projects.filter((p) => !moved.includes(p)), ...moved]
    this.sectionList = this.sectionList.filter((s) => s.id !== id)
    await this.save()
  }

  /** The order of separators and projects the user dragged them into (shared/sections.ts). */
  async arrange(layout: readonly SectionLayout[]): Promise<void> {
    const next = applyLayout(this.projects, this.sectionList, layout)
    this.projects = next.projects
    this.sectionList = next.sections
    await this.save()
  }

  /** Puts a project under a separator, first there. */
  async moveTo(id: string, sectionId: string): Promise<void> {
    await this.place(id, { sectionId })
  }

  /**
   * Puts a project under a separator (default: that of `after`, else its own): first, last, or right
   * after the project `after`, which has to be under it.
   */
  async place(id: string, where: { sectionId?: string; after?: string; position?: 'first' | 'last' }): Promise<void> {
    const project = this.get(id)
    if (!project) throw new Error('Das Projekt gibt es nicht mehr.')
    const after = where.after ? this.get(where.after) : undefined
    if (where.after && !after) throw new Error('Das Projekt, nach dem es kommen soll, gibt es nicht mehr.')
    const sectionId = where.sectionId ?? (after ? sectionIdOf(after, this.sectionList) : sectionIdOf(project, this.sectionList))
    if (!this.section(sectionId)) throw new Error('Den Trenner gibt es nicht mehr.')
    const layout = layoutOf(this.projects, this.sectionList)
    const list = (layout.find((entry) => entry.id === sectionId)?.projects ?? []).filter((p) => p !== id)
    let before: string | null
    if (after) {
      const at = list.indexOf(after.id)
      if (at < 0) throw new Error(`„${after.name}“ steht unter einem anderen Trenner.`)
      before = list[at + 1] ?? null
    } else before = where.position === 'last' ? null : (list[0] ?? null)
    await this.arrange(moveProject(layout, id, sectionId, before))
  }

  /**
   * Gathers under a separator with a folder the projects in that folder for which it is the innermost
   * separator, from the default one and from separators of folders around it (`FlowTech\Produkte\app`
   * leaves „FlowTech“ for „Produkte“), and orders its projects by their last activity: for a separator
   * that has just come about. Those the user put under a separator without a folder stay there.
   */
  async gather(sectionId: string): Promise<void> {
    const section = this.section(sectionId)
    if (!section) return
    const layout = layoutOf(this.projects, this.sectionList)
    const own = layout.find((entry) => entry.id === sectionId)!
    const joining: string[] = []
    if (section.path) {
      for (const entry of layout) {
        if (entry.id === sectionId) continue
        const from = this.section(entry.id)
        // Only a more general one gives its projects away.
        if (entry.id !== DEFAULT_SECTION_ID && !(from?.path && inFolder(section.path, from.path))) continue
        const leaving = entry.projects.filter((id) => sectionForPath(this.get(id)!.path, this.sectionList) === sectionId)
        entry.projects = entry.projects.filter((id) => !leaving.includes(id))
        joining.push(...leaving)
      }
    }
    const at = (id: string) => this.get(id)?.updatedAt ?? 0
    own.projects = [...own.projects, ...joining].sort((a, b) => at(b) - at(a))
    await this.arrange(layout)
  }

  private async save(): Promise<void> {
    await writeJsonAtomic(this.file, { version: 2, sections: this.sectionList, projects: this.projects }, { guarded: true })
    this.emit('changed', this.list())
    this.emit('sections', this.sections())
  }
}

export function folderKey(path: string): string {
  const normalized = resolve(path).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? normalized.toLowerCase().replace(/\//g, '\\') : normalized
}
