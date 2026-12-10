import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '@shared/defaults'
import type { ManageAnswer } from '@shared/manage'
import type { AppSettings, Project, ProjectSection, SessionMeta } from '@shared/types'
import { moveFolder } from '../accounts/project-relocate'
import type { FolderLocker } from '../lib/folder-lockers'
import type { ProgramInfo } from '../lib/programs'
import { ManageOps, type ManageDeps } from './manage-ops'
import type { PeerChat } from './session-service'

// The real move, unless a test lets it fail as a locked folder does.
vi.mock('../accounts/project-relocate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../accounts/project-relocate')>()
  return { ...actual, moveFolder: vi.fn(actual.moveFolder) }
})

let root: string
let settings: AppSettings
let projects: Project[]
let sections: ProjectSection[]
let metas: SessionMeta[]
let peers: PeerChat[]
let busy: Set<string>
let programs: ProgramInfo[]
let runs: { sessionId: string; pid: number }[]
let terminals: { id: string; sessionId: string; pid: number; cwd: string }[]
let lockers: FolderLocker[]
/** What programs_close ended: those are no longer running. */
let ended: Set<number>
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
  runs = []
  terminals = []
  lockers = []
  ended = new Set()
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
      place: vi.fn(async () => undefined),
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
      stop: vi.fn(async () => undefined),
      runPids: () => runs,
      checkChats: vi.fn(async () => []),
      takeMemory: vi.fn(async () => null),
    },
    settings: {
      get: () => settings,
      update: vi.fn(async (patch) => void (settings = { ...settings, defaults: { ...settings.defaults, ...patch.defaults } })),
    },
    cliFolders: () => ({ claude: [], codex: [] }),
    trash: vi.fn(async () => undefined),
    releaseTrees: vi.fn(),
    programs: {
      list: async () => programs,
      close: vi.fn(async (pid: number) => void ended.add(pid)),
      running: (pid: number) => programs.some((p) => p.pid === pid) && !ended.has(pid),
    },
    terminals: { processes: () => terminals, kill: vi.fn() },
    lockers: vi.fn(async () => lockers),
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

  it('lists subprojects below their project and folders without one as groups', async () => {
    projects.push(project('p3', 'Core', join(root, 'app', 'packages', 'core')), project('p4', 'Docs', join(root, 'app', 'docs')))
    const text = textOf(await new ManageOps(deps).run(me, 'project_list', {}, null))
    const lines = text.split('\n')
    const at = (start: string) => lines.findIndex((l) => l.startsWith(start))
    expect(at('- "App"')).toBeGreaterThan(0)
    expect(at(`  - folder packages\\ (${join(root, 'app', 'packages')})`)).toBeGreaterThan(at('- "App"'))
    expect(at('    - "Core"')).toBeGreaterThan(at('  - folder packages'))
    expect(at('  - "Docs"')).toBeGreaterThan(at('- "App"'))
    expect(text).toContain('Indented: subprojects')

    settings.appearance.nestProjects = false
    const flat = textOf(await new ManageOps(deps).run(me, 'project_list', {}, null))
    expect(flat).toContain('\n- "Core"')
    expect(flat).not.toContain('folder packages')
  })

  it('places a project after another or first, checking everything before changing anything', async () => {
    projects.push(project('p3', 'Shop', join(root, 'shop'), 's1'))
    const ops = new ManageOps(deps)
    expect(textOf(await ops.run(me, 'project_update', { project: 'Shop', position: 'first' }, null))).toBe('Project "Shop": moved first under its separator.')
    expect(deps.projects.place).toHaveBeenLastCalledWith('p3', { position: 'first' })
    expect(textOf(await ops.run(me, 'project_update', { project: 'App', after: 'Shop' }, null))).toBe('Project "App": put under "Kunden", after "Shop".')
    expect(deps.projects.place).toHaveBeenLastCalledWith('p1', { after: 'p3' })

    const wrong = await ops.run(me, 'project_update', { project: 'App', name: 'Neu', section: 'Projekte', after: 'Shop' }, null)
    expect(wrong).toMatchObject({ isError: true })
    expect(deps.projects.update).not.toHaveBeenCalled()
    expect(await ops.run(me, 'project_update', { project: 'App', after: 'Shop', position: 'last' }, null)).toMatchObject({ isError: true })
  })

  it('says when a new project is a subproject of another', async () => {
    mkdirSync(join(root, 'app', 'web'))
    const text = textOf(await new ManageOps(deps).run(me, 'project_create', { path: join(root, 'app', 'web') }, null))
    expect(text).toContain(', a subproject of "App"')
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

  it('takes the memory of a chat along to its new folder', async () => {
    vi.mocked(deps.sessions.takeMemory).mockResolvedValueOnce({ mode: 'copy', files: 2, conflicts: ['memory/notes.md'], renamed: [] })
    const answer = await new ManageOps(deps).run(me, 'chat_move', { chats: ['Startseite'], project: 'App', memory: 'copy' }, null)
    expect(deps.sessions.takeMemory).toHaveBeenCalledExactlyOnceWith('c3', join(root, 'site'), 'copy')
    expect(textOf(answer)).toContain('memory copied (2 files; left where it was, as the new folder has them differently: memory/notes.md)')
  })

  it('keeps the folder of a chat that lies in the project already, and takes its memory when nobody else works there', async () => {
    const sub = join(root, 'app', 'hv-import')
    mkdirSync(sub)
    peers.push(chat('c5', 'HV-Import', projects[1]!, { folder: sub }))
    metas.push({ id: 'c5', projectId: 'p2', title: 'HV-Import' } as SessionMeta)
    vi.mocked(deps.sessions.takeMemory).mockResolvedValueOnce({ mode: 'move', files: 6, conflicts: [], renamed: [['memory/a.md', 'a-aus-app-hv-import.md']] })
    const text = textOf(await new ManageOps(deps).run(me, 'chat_move', { chats: ['HV-Import'], project: 'App' }, null))
    expect(deps.sessions.move).toHaveBeenCalledWith('c5', { projectId: 'p1', cwd: sub }, { whileWorking: true })
    // Within its folder: nothing to take along.
    expect(deps.sessions.takeMemory).not.toHaveBeenCalled()
    await new ManageOps(deps).run(me, 'chat_move', { chats: ['HV-Import'], project: 'Website' }, null)
    expect(deps.sessions.takeMemory).toHaveBeenCalledWith('c5', sub, 'auto')
    expect(text).not.toContain('memory')
  })

  it('says why the memory stayed with the old folder', async () => {
    vi.mocked(deps.sessions.takeMemory).mockResolvedValueOnce({ mode: 'stayed', chats: 1, transcripts: 2 })
    const text = textOf(await new ManageOps(deps).run(me, 'chat_move', { chats: ['Startseite'], project: 'App' }, null))
    expect(text).toContain('its memory stayed with the old folder, where 1 other chat and 2 sessions of Claude Code still work')
  })

  it('names the memory a deleted chat left for chats to come', async () => {
    vi.mocked(deps.sessions.remove).mockResolvedValueOnce({ removed: ['c2'], trashed: 1, bytes: 10, openElsewhere: [], failed: 0, memoryKept: [join(root, 'app')] })
    const done = await new ManageOps(deps).run(me, 'chat_delete', { chats: ['c2'] }, { items: ['Fehler suchen'] })
    expect(textOf(done)).toContain(`Claude Code's memory of \`${join(root, 'app')}\` stays`)
  })

  it.runIf(process.platform === 'win32')('spells the project of the target as the disk does', async () => {
    projects[0]!.path = join(root, 'APP')
    await new ManageOps(deps).run(me, 'chat_move', { chats: ['Fehler suchen'], folder: join(root, 'APP') }, null)
    expect(deps.projects.remapFolders).toHaveBeenCalledWith(join(root, 'APP'), expect.stringMatching(/[\\/]app$/))
    expect(deps.sessions.remapFolders).toHaveBeenCalledWith(join(root, 'APP'), expect.stringMatching(/[\\/]app$/))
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

  it('ends what of Nexa holds the folder once ticked, and checks the chats afterwards', async () => {
    const site = join(root, 'site')
    const to = join(root, 'neu')
    runs = [{ sessionId: 'c1', pid: 5000 }]
    terminals = [{ id: 't1', sessionId: 'c3', pid: 5100, cwd: join(site, 'src') }]
    programs = [
      { pid: 5000, name: 'claude.exe', parentPid: process.pid, path: null, commandLine: 'claude' },
      // An MCP server of the own chat's CLI, run from the folder.
      { pid: 5001, name: 'python.exe', parentPid: 5000, path: null, commandLine: `uv run --directory ${join(site, 'mcp')} server.py` },
      { pid: 5100, name: 'pwsh.exe', parentPid: process.pid, path: null, commandLine: 'pwsh' },
    ]
    lockers = [{ pid: 5100, name: 'pwsh.exe', path: join(site, 'src') }]
    vi.mocked(deps.sessions.checkChats).mockResolvedValue([
      { id: 'c3', title: 'Startseite', archived: false, folder: to, folderExists: true, transcript: { expected: join(root, 'k-neu', 'c3.jsonl'), found: join(root, 'k-site', 'c3.jsonl') } },
    ])
    const ops = new ManageOps(deps)
    const dry = await ops.run(me, 'project_relocate', { project: 'Website', to, dryRun: true }, null)
    expect(textOf(dry)).toContain('Terminal von Nexa im Chat „Startseite“ (PID 5100)')
    const form = confirmOf(await ops.run(me, 'project_relocate', { project: 'Website', to }, null))
    expect(form?.fields?.map((f) => f.key)).toEqual(['terminals', 'processes'])
    expect(form?.fields?.[0]?.options).toEqual(['Terminal von „Startseite“ (PID 5100)'])
    expect(form?.fields?.[1]?.options).toEqual(['python.exe (PID 5001)'])
    expect(form?.fields?.[1]?.details?.[0]).toContain('unter der CLI von „Ich“')
    const done = textOf(
      await ops.run(me, 'project_relocate', { project: 'Website', to }, { terminals: ['Terminal von „Startseite“ (PID 5100)'], processes: ['python.exe (PID 5001)'] }),
    )
    expect(deps.terminals.kill).toHaveBeenCalledExactlyOnceWith('t1')
    expect(deps.programs.close).toHaveBeenCalledExactlyOnceWith(5001, true)
    expect(existsSync(to)).toBe(true)
    expect(done).toContain('Ruf nexa_reload auf')
    expect(deps.sessions.checkChats).toHaveBeenCalledWith(to, false)
    expect(done).toContain(`- „Startseite“: sein Verlauf liegt in \`${join(root, 'k-site')}\` statt in \`${join(root, 'k-neu')}\``)
    expect(done).toContain('project_check mit repair: true')
  })

  it('names who holds the folder when the move fails on it', async () => {
    const site = join(root, 'site')
    const to = join(root, 'neu')
    programs = [{ pid: 7000, name: 'Code.exe', parentPid: 1, path: 'C:\\Code\\Code.exe', commandLine: null }]
    lockers = [{ pid: 7000, name: 'Code.exe', path: join(site, 'index.html') }]
    const ops = new ManageOps(deps)
    expect(confirmOf(await ops.run(me, 'project_relocate', { project: 'Website', to }, null))?.description).toContain('Code.exe (PID 7000) außerhalb von Nexa')
    vi.mocked(moveFolder).mockRejectedValueOnce(Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' }))
    const failed = await ops.run(me, 'project_relocate', { project: 'Website', to }, {})
    expect(failed).toMatchObject({ isError: true })
    expect(textOf(failed)).toContain('Alles ist zurückgebaut.')
    expect(textOf(failed)).toContain(`Code.exe (PID 7000) außerhalb von Nexa: \`${join(site, 'index.html')}\``)
    expect(deps.projects.remapFolders).not.toHaveBeenCalled()
    expect(existsSync(site)).toBe(true)
  })

  it('takes the folders it made for the new place away again when the move fails', async () => {
    const to = join(root, 'ziel', 'tief', 'site')
    vi.mocked(moveFolder).mockRejectedValueOnce(Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' }))
    const failed = await new ManageOps(deps).run(me, 'project_relocate', { project: 'Website', to }, {})
    expect(failed).toMatchObject({ isError: true })
    expect(existsSync(join(root, 'ziel'))).toBe(false)
    expect(existsSync(join(root, 'site'))).toBe(true)
  })
})

describe('ManageOps project_check and separators', () => {
  it('lists the chats whose conversation lies elsewhere and repairs when asked', async () => {
    const site = join(root, 'site')
    vi.mocked(deps.sessions.checkChats).mockResolvedValue([
      { id: 'c3', title: 'Startseite', archived: false, folder: site, folderExists: true, transcript: { expected: join(root, 'a', 'c3.jsonl') } },
      { id: 'c4', title: 'Alt', archived: true, folder: join(site, 'weg'), folderExists: false },
    ])
    const ops = new ManageOps(deps)
    const text = textOf(await ops.run(me, 'project_check', { project: 'Website' }, null))
    expect(deps.sessions.checkChats).toHaveBeenCalledWith(site, false)
    expect(text).toContain('- 1 Chat passt')
    expect(text).toContain(`- „Alt“ (archiviert): sein Ordner \`${join(site, 'weg')}\` fehlt`)
    const all = textOf(await ops.run(me, 'project_check', { all: true, repair: true }, null))
    expect(deps.sessions.checkChats).toHaveBeenLastCalledWith(undefined, true)
    expect(all).toContain('- „Startseite“: passt')
  })

  it('counts a chat repaired just now as one that fits', async () => {
    const site = join(root, 'site')
    vi.mocked(deps.sessions.checkChats).mockResolvedValue([
      { id: 'c3', title: 'Startseite', archived: false, folder: site, folderExists: true, transcript: { expected: join(root, 'neu', 'c3.jsonl'), found: join(root, 'alt', 'c3.jsonl'), repaired: true } },
    ])
    const text = textOf(await new ManageOps(deps).run(me, 'project_check', { project: 'Website', repair: true }, null))
    expect(text).toContain('- 1 Chat passt (1 davon eben repariert)')
    expect(text).toContain(`- „Startseite“: repariert, sein Verlauf lag in \`${join(root, 'alt')}\``)
  })

  it('makes the folder of a new separator only when asked', async () => {
    vi.mocked(deps.projects.createSection).mockImplementation(async (input) => ({ id: 's2', name: input.name ?? 'Neu', ...(input.path ? { path: input.path } : {}) }))
    const ops = new ManageOps(deps)
    const path = join(root, 'kunden')
    const refused = await ops.run(me, 'section_create', { name: 'Kunden', path }, null)
    expect(refused).toMatchObject({ isError: true })
    expect(textOf(refused)).toContain('createFolder: true')
    expect(textOf(await ops.run(me, 'section_create', { name: 'Kunden', path, createFolder: true }, null))).toContain('Separator "Kunden" (id s2)')
    expect(existsSync(path)).toBe(true)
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

  it('counts what is gone as ended, also when taskkill complained about a child, and closes parents first', async () => {
    programs = [
      { pid: 4300, name: 'node.exe', parentPid: 4200, path: null, commandLine: `node ${join(root, 'app', 'worker.js')}` },
      { pid: 4200, name: 'StreamDeck.exe', parentPid: 1, path: join(root, 'app', 'StreamDeck.exe'), commandLine: null },
    ]
    vi.mocked(deps.programs.close).mockImplementationOnce(async (pid) => {
      // The tree ends, yet a child refused access.
      ended.add(pid)
      ended.add(4300)
      throw new Error('FEHLER: Der Prozess mit PID 4301 konnte nicht beendet werden. Zugriff verweigert')
    })
    const done = textOf(
      await new ManageOps(deps).run(me, 'programs_close', { folder: join(root, 'app'), force: true }, { items: ['node.exe (PID 4300)', 'StreamDeck.exe (PID 4200)'] }),
    )
    expect(vi.mocked(deps.programs.close).mock.calls).toEqual([[4200, true]])
    expect(done).toContain('Ended: StreamDeck.exe (4200), node.exe (4300), with the program it ran under.')
    expect(done).toContain('Zugriff verweigert')
  })

  it('offers what Nexa started besides the CLIs, with the chat it runs for', async () => {
    const app = join(root, 'app')
    runs = [{ sessionId: 'c2', pid: 6000 }]
    terminals = [{ id: 't2', sessionId: 'c2', pid: 6100, cwd: app }]
    programs = [
      { pid: 6000, name: 'claude.exe', parentPid: process.pid, path: null, commandLine: `claude --add-dir ${app}` },
      { pid: 6001, name: 'python.exe', parentPid: 6000, path: null, commandLine: `python ${join(app, 'server.py')}` },
      { pid: 6100, name: 'pwsh.exe', parentPid: process.pid, path: null, commandLine: 'pwsh' },
    ]
    // The shell holds the folder as its working directory, which no command line tells.
    lockers = [{ pid: 6100, name: 'pwsh.exe', path: app }]
    const field = confirmOf(await new ManageOps(deps).run(me, 'programs_close', { folder: app }, null))?.fields?.[0]
    expect(field?.options).toEqual(['python.exe (PID 6001)', 'pwsh.exe (PID 6100)'])
    expect(field?.details?.[0]).toContain('unter der CLI von „Fehler suchen“')
    expect(field?.details?.[1]).toContain('im Terminal von „Fehler suchen“')
  })

  it('holds a pause of another device under a key of its own', async () => {
    await new ManageOps(deps).run({ ...me, device: { id: 'd1', name: 'Laptop' } }, 'chats_pause', { interrupt: true }, null)
    expect(deps.sessions.pauseOthers).toHaveBeenCalledWith('device:d1:c1', true, 'Laptop › Ich')
    expect(await new ManageOps(deps).run(null, 'chats_pause', {}, null)).toMatchObject({ isError: true })
  })
})
