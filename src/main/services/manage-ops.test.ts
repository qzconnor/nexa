import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '@shared/defaults'
import type { ManageAnswer } from '@shared/manage'
import type { AppSettings, Project, ProjectSection, SessionMeta } from '@shared/types'
import type { ProgramInfo } from '../lib/programs'
import { ManageOps, type ManageDeps } from './manage-ops'
import type { PeerChat } from './session-service'

let root: string
let settings: AppSettings
let projects: Project[]
let sections: ProjectSection[]
let metas: SessionMeta[]
let peers: PeerChat[]
let busy: Set<string>
let programs: ProgramInfo[]
let deps: ManageDeps

const textOf = (answer: ManageAnswer) => ('text' in answer ? answer.text : '')
const confirmOf = (answer: ManageAnswer) => ('confirm' in answer ? answer.confirm : null)
const me = { sessionId: 'c1', title: 'Ich' }

function project(id: string, name: string, path: string, sectionId?: string): Project {
  return { id, name, path, createdAt: 0, updatedAt: 0, ...(sectionId ? { sectionId } : {}) }
}

function chat(id: string, title: string, p: Project, extra: Partial<PeerChat> = {}): PeerChat {
  return { id, title, provider: 'claude', projectId: p.id, project: p.name, folder: p.path, status: 'idle', updatedAt: 0, archived: false, ...extra }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexa-manage-'))
  settings = defaultSettings()
  const app = project('p1', 'App', join(root, 'app'))
  const site = project('p2', 'Website', join(root, 'site'), 's1')
  mkdirSync(app.path)
  mkdirSync(site.path)
  projects = [app, site]
  sections = [
    { id: 'default', name: 'Projekte' },
    { id: 's1', name: 'Kunden' },
  ]
  peers = [chat('c1', 'Ich', app), chat('c2', 'Fehler suchen', app), chat('c3', 'Startseite', site), chat('c4', 'Alt', site, { archived: true })]
  metas = peers.map((c) => ({ id: c.id, projectId: c.projectId, archived: c.archived, title: c.title }) as SessionMeta)
  busy = new Set()
  programs = []
  deps = {
    projects: {
      list: () => projects,
      get: (id) => projects.find((p) => p.id === id),
      byPath: (path) => projects.find((p) => p.path === path),
      create: vi.fn(async (input) => {
        const made = project(`p${projects.length + 1}`, input.name ?? 'Neu', input.path)
        projects.push(made)
        return made
      }),
      update: vi.fn(async (id, patch) => Object.assign(projects.find((p) => p.id === id)!, patch)),
      remove: vi.fn(async (id) => void (projects = projects.filter((p) => p.id !== id))),
      sections: () => sections,
      createSection: vi.fn(),
      updateSection: vi.fn(),
      removeSection: vi.fn(),
      moveTo: vi.fn(async () => undefined),
      gather: vi.fn(async () => undefined),
      remapFolders: vi.fn(async () => ({ projects: ['p1'], undo: async () => undefined })),
    },
    sessions: {
      list: () => metas,
      peerChats: () => peers,
      move: vi.fn(async (id) => metas.find((m) => m.id === id)!),
      update: vi.fn(async (id) => metas.find((m) => m.id === id)!),
      remove: vi.fn(async (ids) => ({ removed: [...ids], trashed: 0, bytes: 0, openElsewhere: [], failed: 0 })),
      removeProject: vi.fn(async (id) => ({ removed: metas.filter((m) => m.projectId === id).map((m) => m.id), trashed: 0, bytes: 0, openElsewhere: [], failed: 0 })),
      isBusy: (id) => busy.has(id),
      chatsIn: (folder) => peers.filter((c) => c.folder.startsWith(folder)).map((c) => c.id),
      releaseFolder: vi.fn(async () => []),
      remapFolders: vi.fn(() => ({ ids: ['c1', 'c2'], undo: () => undefined })),
      pauseOthers: vi.fn(async () => ({ stopped: ['c2'], working: [], interrupted: [] })),
      resumeOthers: vi.fn(async () => null),
      afterTurn: vi.fn(),
      send: vi.fn(async () => undefined),
    },
    settings: {
      get: () => settings,
      update: vi.fn(async (patch) => void (settings = { ...settings, defaults: { ...settings.defaults, ...patch.defaults } })),
    },
    cliFolders: () => ({ claude: [], codex: [] }),
    trash: vi.fn(async () => undefined),
    releaseTrees: vi.fn(),
    programs: { list: async () => programs, close: vi.fn(async () => undefined) },
  }
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('ManageOps projects', () => {
  it('lists the projects under their separators with the default one', async () => {
    settings.defaults.projectId = 'p2'
    const text = textOf(await new ManageOps(deps).run(me, 'project_list', {}, null))
    expect(text).toContain('Default project for new chats: "Website" (id p2).')
    expect(text).toContain('Separator "Kunden" (id s1)')
    expect(text).toContain(`- "Website": ${join(root, 'site')} (id p2), 2 chats (1 archived), default`)
  })

  it('renames, makes the default and refuses a new folder', async () => {
    const ops = new ManageOps(deps)
    const answer = await ops.run(me, 'project_update', { project: 'app', name: 'Nexa', default: true }, null)
    expect(textOf(answer)).toBe('Project "App": renamed to "Nexa", made the default project for new chats.')
    expect(settings.defaults.projectId).toBe('p1')
    const path = await ops.run(me, 'project_update', { project: 'p1', path: join(root, 'x') }, null)
    expect(path).toMatchObject({ isError: true })
    expect(textOf(path)).toContain('project_relocate')
  })

  it('removes a project only after the user confirmed, never the one of the own chat', async () => {
    const ops = new ManageOps(deps)
    expect(await ops.run(me, 'project_remove', { project: 'App' }, null)).toMatchObject({ isError: true })
    settings.defaults.projectId = 'p2'
    const first = await ops.run(me, 'project_remove', { project: 'Website' }, null)
    expect(confirmOf(first)?.title).toBe('Projekt „Website“ entfernen?')
    expect(deps.sessions.removeProject).not.toHaveBeenCalled()
    const done = await ops.run(me, 'project_remove', { project: 'Website' }, {})
    expect(textOf(done)).toContain('Removed the project "Website" and 2 chats')
    expect(deps.projects.remove).toHaveBeenCalledWith('p2')
    expect(settings.defaults.projectId).toBe('')
  })
})

describe('ManageOps chats', () => {
  it('moves the own chat after its turn and leaves a working one', async () => {
    busy.add('c2')
    busy.add('c3')
    const answer = await new ManageOps(deps).run(me, 'chat_move', { chats: ['self', 'Fehler suchen', 'Startseite'], project: 'App' }, null)
    const text = textOf(answer)
    // Into the folder it works in already: also while it works.
    expect(text).toContain('"Fehler suchen": now in "App"')
    expect(deps.sessions.move).toHaveBeenCalledWith('c2', { projectId: 'p1' }, { whileWorking: true })
    expect(text).toContain('"Startseite": not moved, it is working')
    expect(deps.sessions.afterTurn).not.toHaveBeenCalled()
    expect(deps.sessions.move).toHaveBeenCalledTimes(2)
    // The own chat to another folder waits for its turn to end.
    const away = await new ManageOps(deps).run(me, 'chat_move', { chats: ['self'], project: 'Website' }, null)
    expect(textOf(away)).toContain('as soon as your turn ends')
    expect(deps.sessions.afterTurn).toHaveBeenCalledOnce()
  })

  it('archives what the user left ticked, without the own chat', async () => {
    const ops = new ManageOps(deps)
    const first = await ops.run(me, 'chat_archive', { chats: ['Ich', 'Fehler suchen', 'Startseite'] }, null)
    const form = confirmOf(first)
    expect(form?.fields?.[0]).toMatchObject({ key: 'items', type: 'multiselect', checklist: true, options: ['Fehler suchen', 'Startseite'] })
    const done = await ops.run(me, 'chat_archive', { chats: ['Ich', 'Fehler suchen', 'Startseite'] }, { items: ['Startseite'] })
    expect(deps.sessions.update).toHaveBeenCalledExactlyOnceWith('c3', { archived: true })
    expect(textOf(done)).toContain('The user left 1 unticked')
    expect(textOf(done)).toContain('The chat you are in stays as it is.')
  })

  it('brings archived chats back without asking', async () => {
    const answer = await new ManageOps(deps).run(me, 'chat_archive', { chats: ['c4'], archived: false }, null)
    expect(textOf(answer)).toBe('Brought back: "Alt".')
  })

  it('deletes the ticked chats once confirmed', async () => {
    const ops = new ManageOps(deps)
    expect(confirmOf(await ops.run(me, 'chat_delete', { chats: ['c2', 'c3'] }, null))?.title).toBe('2 Chats löschen?')
    const done = await ops.run(me, 'chat_delete', { chats: ['c2', 'c3'] }, { items: ['Fehler suchen'] })
    expect(deps.sessions.remove).toHaveBeenCalledWith(['c2'])
    expect(textOf(done)).toContain('Deleted 1 chat.')
  })
})

describe('ManageOps project_relocate', () => {
  it('shows the plan in a dry run and refuses while chats work in the folder', async () => {
    const ops = new ManageOps(deps)
    const dry = await ops.run(me, 'project_relocate', { project: 'Website', to: join(root, 'neu'), dryRun: true }, null)
    expect(textOf(dry)).toContain('Dry run, nothing changed.')
    expect(textOf(dry)).toContain('Nexa: 1 Projekt, 2 Chats')
    busy.add('c3')
    const refused = await ops.run(me, 'project_relocate', { project: 'Website', to: join(root, 'neu') }, null)
    expect(refused).toMatchObject({ isError: true })
    expect(textOf(refused)).toContain('"Startseite"')
  })

  it('moves the folder once confirmed and tells how to go back', async () => {
    writeFileSync(join(root, 'site', 'index.html'), '<p>')
    const ops = new ManageOps(deps)
    const to = join(root, 'kunden', 'site')
    expect(confirmOf(await ops.run(me, 'project_relocate', { project: 'p2', to }, null))?.submitLabel).toBe('Umziehen')
    const done = await ops.run(me, 'project_relocate', { project: 'p2', to }, {})
    expect(existsSync(join(to, 'index.html'))).toBe(true)
    expect(deps.projects.remapFolders).toHaveBeenCalledWith(join(root, 'site'), to)
    expect(deps.sessions.remapFolders).toHaveBeenCalled()
    expect(textOf(done)).toContain(`Zurück geht es mit project_relocate von \`${to}\``)
  })

  it('waits for the own turn when the caller works in the folder', async () => {
    const ops = new ManageOps(deps)
    const answer = await ops.run(me, 'project_relocate', { project: 'App', to: join(root, 'app2') }, {})
    expect(textOf(answer)).toContain('as soon as your turn ends')
    expect(existsSync(join(root, 'app'))).toBe(true)
    const [, , task] = vi.mocked(deps.sessions.afterTurn).mock.calls[0]!
    await task()
    expect(existsSync(join(root, 'app2'))).toBe(true)
    expect(deps.sessions.send).toHaveBeenCalledWith('c1', { text: expect.stringContaining('Mach weiter.') })
  })
})

describe('ManageOps files, programs and pauses', () => {
  it('trashes files once confirmed, never a folder with a project in it', async () => {
    const file = join(root, 'alt.log')
    writeFileSync(file, 'x')
    const ops = new ManageOps(deps)
    const first = await ops.run(me, 'files_trash', { paths: [file, root] }, null)
    expect(confirmOf(first)?.fields?.[0]?.options).toEqual([file])
    expect(confirmOf(first)?.description).toBeDefined()
    const done = await ops.run(me, 'files_trash', { paths: [file, root] }, { items: [file] })
    expect(deps.trash).toHaveBeenCalledExactlyOnceWith(file)
    expect(textOf(done)).toContain('a project of Nexa is in it')
  })

  it('closes the ticked programs', async () => {
    programs = [
      { pid: 4100, name: 'Code.exe', parentPid: 1, path: 'C:\\Code\\Code.exe', commandLine: null },
      { pid: 4200, name: 'node.exe', parentPid: 1, path: null, commandLine: `node ${join(root, 'app', 'server.js')}` },
    ]
    const ops = new ManageOps(deps)
    const first = await ops.run(me, 'programs_close', { folder: join(root, 'app') }, null)
    expect(confirmOf(first)?.fields?.[0]?.options).toEqual(['node.exe (PID 4200)'])
    await ops.run(me, 'programs_close', { folder: join(root, 'app'), force: true }, { items: ['node.exe (PID 4200)'] })
    expect(deps.programs.close).toHaveBeenCalledExactlyOnceWith(4200, true)
  })

  it('holds a pause of another device under a key of its own', async () => {
    await new ManageOps(deps).run({ ...me, device: { id: 'd1', name: 'Laptop' } }, 'chats_pause', { interrupt: true }, null)
    expect(deps.sessions.pauseOthers).toHaveBeenCalledWith('device:d1:c1', true, 'Laptop › Ich')
    expect(await new ManageOps(deps).run(null, 'chats_pause', {}, null)).toMatchObject({ isError: true })
  })
})
