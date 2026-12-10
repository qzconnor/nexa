import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeProjectKey, type ClaudePaths, type CodexPaths } from './cli-files'
import { memoryLabel } from './claude-merge'
import { moveFolder, planCliRelocation, remapCodexProjects, remapGitConfig, runSteps } from './project-relocate'

let root: string
let from: string
let to: string
let claude: ClaudePaths
let codex: CodexPaths

const transcript = (cwd: string) => `${JSON.stringify({ type: 'user', cwd, message: { content: 'Hallo' } })}\n`
const lastLine = (file: string) => JSON.parse(readFileSync(file, 'utf8').trim().split('\n').at(-1) ?? 'null') as Record<string, unknown>

function projectDir(cwd: string, files: Record<string, string>): string {
  const dir = join(claude.projectsDir, claudeProjectKey(cwd))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  return dir
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexa-relocate-'))
  from = join(root, 'work', 'app')
  to = join(root, 'neu', 'app')
  const claudeDir = join(root, 'claude')
  claude = { configDir: claudeDir, credentialsFile: join(claudeDir, '.credentials.json'), globalConfigFile: join(claudeDir, '.claude.json'), projectsDir: join(claudeDir, 'projects') }
  const codexDir = join(root, 'codex')
  codex = { configDir: codexDir, authFile: join(codexDir, 'auth.json'), configFile: join(codexDir, 'config.toml'), sessionsDir: join(codexDir, 'sessions') }
  mkdirSync(claude.projectsDir, { recursive: true })
  mkdirSync(codexDir, { recursive: true })
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('planCliRelocation', () => {
  it('moves the Claude Code folders of the project and its subfolders, rewrites the configs, and undoes it all', async () => {
    const own = projectDir(from, { 's1.jsonl': transcript(from), 'memory/MEMORY.md': '# Merken' })
    const sub = projectDir(join(from, 'pkg'), { 's2.jsonl': transcript(join(from, 'pkg')) })
    // Only named alike: its transcript says it works in another folder.
    const alike = projectDir(`${from}-alt`, { 's3.jsonl': transcript(`${from}-alt`) })
    const slash = (path: string) => path.replaceAll('\\', '/')
    const config = { projects: { [slash(from)]: { allowedTools: [] }, [slash(root)]: {} }, githubRepoPaths: { 'me/app': [from] } }
    writeFileSync(claude.globalConfigFile, JSON.stringify(config))
    const toml = `model = "x"\n[projects.'${from}']\ntrust_level = "trusted"\n\n[projects.'${root}']\ntrust_level = "trusted"\n`
    writeFileSync(codex.configFile, toml)

    const plan = await planCliRelocation({ claude: [claude], codex: [codex] }, from, to)
    expect(plan.lines).toHaveLength(4)
    expect(plan.skipped).toEqual([])
    const target = join(claude.projectsDir, claudeProjectKey(to))
    expect(plan.movedFile(join(own, 's1.jsonl'))).toBe(join(target, 's1.jsonl'))
    expect(plan.movedFile(join(alike, 's3.jsonl'))).toBeNull()

    const done = await plan.apply()
    expect(existsSync(own)).toBe(false)
    expect(readFileSync(join(target, 'memory', 'MEMORY.md'), 'utf8')).toBe('# Merken')
    expect(lastLine(join(target, 's1.jsonl'))).toEqual({ type: 'relocated', sessionId: 's1', relocatedCwd: to })
    const subTarget = join(claude.projectsDir, claudeProjectKey(join(to, 'pkg')))
    expect(lastLine(join(subTarget, 's2.jsonl'))).toMatchObject({ relocatedCwd: join(to, 'pkg') })
    expect(existsSync(join(alike, 's3.jsonl'))).toBe(true)
    const written = JSON.parse(readFileSync(claude.globalConfigFile, 'utf8')) as typeof config
    expect(Object.keys(written.projects)).toEqual([slash(to), slash(root)])
    expect(written.githubRepoPaths['me/app']).toEqual([to])
    expect(readFileSync(codex.configFile, 'utf8')).toContain(`[projects.'${to}']`)
    expect(readFileSync(codex.configFile, 'utf8')).toContain(`[projects.'${root}']`)

    await done.undo()
    expect(readFileSync(join(own, 's1.jsonl'), 'utf8')).toBe(transcript(from))
    expect(readFileSync(join(sub, 's2.jsonl'), 'utf8')).toBe(transcript(join(from, 'pkg')))
    expect(existsSync(target)).toBe(false)
    expect(JSON.parse(readFileSync(claude.globalConfigFile, 'utf8'))).toEqual(config)
    expect(readFileSync(codex.configFile, 'utf8')).toBe(toml)
  })

  it('merges into a Claude Code folder that is there already, without overwriting its memory', async () => {
    const own = projectDir(from, { 'alt.jsonl': transcript(from), 'memory/A.md': 'alt A', 'memory/B.md': 'alt B' })
    const target = projectDir(to, { 'neu.jsonl': transcript(to), 'memory/A.md': 'neu A' })

    const plan = await planCliRelocation({ claude: [claude], codex: [] }, from, to)
    await plan.apply()

    expect(readFileSync(join(target, 'memory', 'A.md'), 'utf8')).toBe('neu A')
    expect(readFileSync(join(target, 'memory', 'B.md'), 'utf8')).toBe('alt B')
    // The memory both have differently comes along under a name telling where from (its last two folders).
    const label = memoryLabel(from)
    expect(readFileSync(join(target, 'memory', `A-aus-${label}.md`), 'utf8')).toBe('alt A')
    expect(existsSync(join(own, 'memory'))).toBe(false)
    expect(plan.skipped).toHaveLength(0)
    expect(plan.notes.join('\n')).toContain(`A-aus-${label}.md`)
    expect(lastLine(join(target, 'alt.jsonl'))).toMatchObject({ type: 'relocated', relocatedCwd: to })
    // The session that was there already goes on where it was.
    expect(readFileSync(join(target, 'neu.jsonl'), 'utf8')).toBe(transcript(to))
  })

  it('takes along the folders of subfolders with spaces, also when a transcript began elsewhere', async () => {
    const einzug = join(from, 'Haus Slaveevo', 'Einzug')
    const outlander = join(from, '3D', 'Mitsubishi Outlander')
    mkdirSync(einzug, { recursive: true })
    mkdirSync(outlander, { recursive: true })
    const threeD = projectDir(join(from, '3D'), { 'a.jsonl': transcript(join(from, '3D')) })
    // Moved here by chat_move: its first line still names the folder it began in.
    const moved = `${transcript(join(root, 'irgendwo'))}${JSON.stringify({ type: 'relocated', relocatedCwd: einzug })}\n`
    const einzugDir = projectDir(einzug, { 'b.jsonl': moved })
    const outlanderDir = projectDir(outlander, { 'c.jsonl': transcript(outlander) })

    const plan = await planCliRelocation({ claude: [claude], codex: [] }, from, to)
    expect(plan.skipped).toEqual([])
    await plan.apply()

    for (const dir of [threeD, einzugDir, outlanderDir]) expect(existsSync(dir)).toBe(false)
    expect(lastLine(join(claude.projectsDir, claudeProjectKey(join(to, 'Haus Slaveevo', 'Einzug')), 'b.jsonl'))).toMatchObject({ relocatedCwd: join(to, 'Haus Slaveevo', 'Einzug') })
    expect(existsSync(join(claude.projectsDir, claudeProjectKey(join(to, '3D', 'Mitsubishi Outlander')), 'c.jsonl'))).toBe(true)
  })

  it('puts a subfolder’s Claude Code folder where its own folder goes, not into its parent’s', async () => {
    mkdirSync(join(from, 'repo'), { recursive: true })
    projectDir(from, { 'parent.jsonl': transcript(from) })
    // A chat moved from the parent into `repo`: the transcript starts with the parent.
    projectDir(join(from, 'repo'), { 'child.jsonl': `${transcript(from)}${JSON.stringify({ type: 'relocated', relocatedCwd: join(from, 'repo') })}\n` })

    const plan = await planCliRelocation({ claude: [claude], codex: [] }, from, to)
    await plan.apply()

    expect(existsSync(join(claude.projectsDir, claudeProjectKey(join(to, 'repo')), 'child.jsonl'))).toBe(true)
    expect(existsSync(join(claude.projectsDir, claudeProjectKey(to), 'child.jsonl'))).toBe(false)
  })

  it('finds the folders by the transcripts when the subfolder is gone, and says which it leaves', async () => {
    projectDir(join(from, 'weg'), { 'd.jsonl': transcript(join(from, 'weg')) })
    const unknown = projectDir(join(from, 'leer'), { 'memory/MEMORY.md': '# Merken' })

    const plan = await planCliRelocation({ claude: [claude], codex: [] }, from, to)
    await plan.apply()

    expect(existsSync(join(claude.projectsDir, claudeProjectKey(join(to, 'weg')), 'd.jsonl'))).toBe(true)
    expect(existsSync(unknown)).toBe(true)
    expect(plan.skipped).toEqual([expect.stringContaining(`„${claudeProjectKey(join(from, 'leer'))}“`)])
  })

  it('finds the folders where the folder is already, with moveFolder: false', async () => {
    mkdirSync(join(to, 'sub'), { recursive: true })
    const own = projectDir(from, { 'a.jsonl': transcript(from) })
    const sub = projectDir(join(from, 'sub'), { 'b.jsonl': transcript(join(from, 'sub')) })

    await (await planCliRelocation({ claude: [claude], codex: [] }, from, to)).apply()

    expect(existsSync(own) || existsSync(sub)).toBe(false)
    expect(existsSync(join(claude.projectsDir, claudeProjectKey(join(to, 'sub')), 'b.jsonl'))).toBe(true)
  })

  it.runIf(process.platform === 'win32')('compares the names without case on Windows and takes the new spelling', async () => {
    mkdirSync(join(from, 'Ortrud'), { recursive: true })
    // Begun with a lower case drive letter and another spelling of the subfolder.
    const lower = (path: string) => path.charAt(0).toLowerCase() + path.slice(1)
    const own = projectDir(lower(from), { 'a.jsonl': transcript(lower(from)) })
    const ortrud = projectDir(join(lower(from), 'ortrud'), { 'b.jsonl': transcript(join(lower(from), 'ortrud')) })
    const upper = to.charAt(0).toUpperCase() + to.slice(1)

    await (await planCliRelocation({ claude: [claude], codex: [] }, from, upper)).apply()

    expect(existsSync(own) && readFileSync(join(own, 'a.jsonl'), 'utf8') === transcript(lower(from))).toBe(false)
    const names = readdirSync(claude.projectsDir)
    expect(names).toContain(claudeProjectKey(upper))
    expect(names).toContain(claudeProjectKey(join(upper, 'Ortrud')))
    expect(existsSync(ortrud)).toBe(false)
  })

  it.runIf(process.platform === 'win32')('renames a folder whose name changes only in case', async () => {
    const lower = join(root, 'work', 'ortrud')
    mkdirSync(lower, { recursive: true })
    projectDir(join(root, 'work', 'Ortrud'), { 'a.jsonl': transcript(join(root, 'work', 'Ortrud')) })

    await (await planCliRelocation({ claude: [claude], codex: [] }, join(root, 'work', 'Ortrud'), lower)).apply()

    expect(readdirSync(claude.projectsDir)).toEqual([claudeProjectKey(lower)])
    expect(lastLine(join(claude.projectsDir, claudeProjectKey(lower), 'a.jsonl'))).toMatchObject({ relocatedCwd: lower })
  })

  it('merges file by file, joins the memory indexes, reports conflicts and undoes it', async () => {
    const own = projectDir(from, {
      'neu.jsonl': transcript(from),
      'gleich.jsonl': transcript(to),
      'streit.jsonl': transcript(from),
      's1/subagents/a.jsonl': 'a',
      'memory/MEMORY.md': '# Memory\n- [A](a.md) — alt\n- [B](b.md) — von hier\n',
      'memory/b.md': 'B',
    })
    const target = projectDir(to, { 'gleich.jsonl': transcript(to), 'streit.jsonl': transcript(to), 's1/subagents/b.jsonl': 'b', 'memory/MEMORY.md': '# Memory\n- [A](a.md) — alt' })

    const plan = await planCliRelocation({ claude: [claude], codex: [] }, from, to)
    expect(plan.lines[0]).toContain('zusammengeführt')
    const done = await plan.apply()

    expect(readFileSync(join(target, 'memory', 'MEMORY.md'), 'utf8')).toBe('# Memory\n- [A](a.md) — alt\n- [B](b.md) — von hier\n')
    expect(readFileSync(join(target, 'memory', 'b.md'), 'utf8')).toBe('B')
    expect(readdirSync(join(target, 's1', 'subagents')).sort()).toEqual(['a.jsonl', 'b.jsonl'])
    expect(readFileSync(join(target, 'streit.jsonl'), 'utf8')).toBe(transcript(to))
    expect(lastLine(join(target, 'neu.jsonl'))).toMatchObject({ type: 'relocated', relocatedCwd: to })
    // Only the conflict is left.
    expect(readdirSync(own)).toEqual(['streit.jsonl'])
    expect(plan.skipped).toEqual([expect.stringContaining('Konflikt: „streit.jsonl“')])

    await done.undo()
    expect(readFileSync(join(own, 'gleich.jsonl'), 'utf8')).toBe(transcript(to))
    expect(readFileSync(join(own, 'memory', 'MEMORY.md'), 'utf8')).toContain('von hier')
    expect(readFileSync(join(own, 'neu.jsonl'), 'utf8')).toBe(transcript(from))
    expect(readFileSync(join(target, 'memory', 'MEMORY.md'), 'utf8')).toBe('# Memory\n- [A](a.md) — alt')
    expect(readdirSync(join(target, 's1', 'subagents'))).toEqual(['b.jsonl'])
  })

  it('moves the paths of MCP servers, of the projects’ own files and of Git along', async () => {
    mkdirSync(join(from, 'mail-mcp'), { recursive: true })
    const slash = (path: string) => path.replaceAll('\\', '/')
    const server = { command: 'uv', args: ['--directory', join(from, 'mail-mcp'), 'run', 'mail'], env: { DATA: `${join(from, 'daten')};${join(root, 'x')}` } }
    writeFileSync(claude.globalConfigFile, JSON.stringify({ mcpServers: { mail: server }, projects: { [slash(root)]: { mcpServers: { local: { command: join(from, 'tool.exe') } } } } }))
    writeFileSync(join(from, '.mcp.json'), JSON.stringify({ mcpServers: { docs: { command: 'node', args: [join(from, 'docs', 'server.js')] } } }))
    writeFileSync(codex.configFile, `[mcp_servers.mail]\ncommand = "uv"\nargs = ["--directory", ${JSON.stringify(join(from, 'mail-mcp'))}]\n\n[other]\npath = ${JSON.stringify(from)}\n`)
    const gitconfig = join(root, '.gitconfig')
    const git = `[safe]\n\tdirectory = ${slash(from)}\n\tdirectory = ${slash(root)}/anderes\n[includeIf "gitdir:${slash(from)}/"]\n\tpath = ${slash(join(from, '.gitconfig-work'))}\n[user]\n\tname = ${slash(from)}\n`
    writeFileSync(gitconfig, git)

    const plan = await planCliRelocation({ claude: [claude], codex: [codex], gitConfigs: [gitconfig], home: join(root, 'home') }, from, to)
    expect(plan.notes.join('\n')).toContain('mail, local')
    mkdirSync(join(to, '..'), { recursive: true })
    await moveFolder(from, to)
    const done = await plan.apply()

    const written = JSON.parse(readFileSync(claude.globalConfigFile, 'utf8')) as { mcpServers: { mail: typeof server }; projects: Record<string, { mcpServers: { local: { command: string } } }> }
    expect(written.mcpServers.mail.args[1]).toBe(join(to, 'mail-mcp'))
    expect(written.mcpServers.mail.env.DATA).toBe(`${join(to, 'daten')};${join(root, 'x')}`)
    expect(written.projects[slash(root)]!.mcpServers.local.command).toBe(join(to, 'tool.exe'))
    expect(readFileSync(join(to, '.mcp.json'), 'utf8')).toContain(JSON.stringify(join(to, 'docs', 'server.js')))
    const toml = readFileSync(codex.configFile, 'utf8')
    expect(toml).toContain(JSON.stringify(join(to, 'mail-mcp')))
    expect(toml).toContain(`path = ${JSON.stringify(from)}`)
    expect(readFileSync(gitconfig, 'utf8')).toBe(
      `[safe]\n\tdirectory = ${slash(to)}\n\tdirectory = ${slash(root)}/anderes\n[includeIf "gitdir:${slash(to)}/"]\n\tpath = ${slash(join(to, '.gitconfig-work'))}\n[user]\n\tname = ${slash(from)}\n`,
    )

    await done.undo()
    expect(JSON.parse(readFileSync(claude.globalConfigFile, 'utf8')).mcpServers.mail).toEqual(server)
    expect(readFileSync(gitconfig, 'utf8')).toBe(git)
  })

  it('sets links from outside into the folder anew and puts them back on undo', async () => {
    mkdirSync(join(from, 'plugin'), { recursive: true })
    writeFileSync(join(from, 'plugin', 'manifest.json'), '{}')
    const plugins = join(root, 'appdata', 'Elgato', 'StreamDeck', 'Plugins')
    mkdirSync(plugins, { recursive: true })
    const link = join(plugins, 'com.example.sdPlugin')
    symlinkSync(join(from, 'plugin'), link, 'junction')

    const plan = await planCliRelocation({ claude: [claude], codex: [], linkRoots: [{ path: join(root, 'appdata'), depth: 4 }] }, from, to)
    expect(plan.lines).toEqual([`Verknüpfungen von außen in den Ordner neu setzen: \`${link}\``])
    mkdirSync(join(to, '..'), { recursive: true })
    await moveFolder(from, to)
    const done = await plan.apply()
    expect(readlinkSync(link).replace(/^\\\\\?\\/, '').replace(/[\\/]$/, '')).toBe(join(to, 'plugin'))
    expect(readFileSync(join(link, 'manifest.json'), 'utf8')).toBe('{}')

    await done.undo()
    expect(readlinkSync(link).replace(/^\\\\\?\\/, '').replace(/[\\/]$/, '')).toBe(join(from, 'plugin'))
  })

  it('plans nothing where the CLIs know nothing of the folder', async () => {
    const plan = await planCliRelocation({ claude: [claude], codex: [codex] }, from, to)
    expect(plan.lines).toEqual([])
    await expect(plan.apply()).resolves.toBeDefined()
  })
})

describe('remapCodexProjects', () => {
  const move = (path: string) => (path.toLowerCase().startsWith('c:\\alt') ? `C:\\neu${path.slice('C:\\alt'.length)}` : null)

  it('rewrites the headers of moved folders and keeps how they were quoted', () => {
    const text = `[projects.'C:\\alt\\app']\ntrust_level = "trusted"\n[projects."C:\\\\alt\\\\lib"]\n[projects.'D:\\anderes']\n`
    expect(remapCodexProjects(text, move)).toBe(`[projects.'C:\\neu\\app']\ntrust_level = "trusted"\n[projects."C:\\\\neu\\\\lib"]\n[projects.'D:\\anderes']\n`)
  })

  it('leaves a header whose new path has an entry already', () => {
    const text = `[projects.'C:\\alt']\n[projects.'C:\\neu']\n`
    expect(remapCodexProjects(text, move)).toBe(text)
  })

  it('takes a new spelling of the same folder', () => {
    const text = `[projects.'C:\\Arbeit\\Neu-Quelle']\ntrust_level = "trusted"\n`
    const respell = (path: string) => (path.toLowerCase() === 'c:\\arbeit\\neu-quelle' ? 'C:\\Arbeit\\neu-quelle' : null)
    expect(remapCodexProjects(text, respell)).toBe(`[projects.'C:\\Arbeit\\neu-quelle']\ntrust_level = "trusted"\n`)
  })
})

describe('remapGitConfig', () => {
  it('moves Git’s folders in the home folder written with ~ too', () => {
    const home = 'C:\\Users\\flori'
    const text = '[safe]\n\tdirectory = ~/Documents/FlowTech/WebSites\n[includeIf "gitdir/i:~/Documents/FlowTech/"]\n\tpath = ~/.gitconfig-flowtech\n'
    expect(remapGitConfig(text, 'C:\\Users\\flori\\Documents\\FlowTech', 'C:\\Users\\flori\\Workspace\\FlowTech', home)).toBe(
      '[safe]\n\tdirectory = ~/Workspace/FlowTech/WebSites\n[includeIf "gitdir/i:~/Workspace/FlowTech/"]\n\tpath = ~/.gitconfig-flowtech\n',
    )
    expect(remapGitConfig(text, 'C:\\Users\\flori\\Documents\\FlowTech', 'D:\\Arbeit', home)).toContain('directory = D:/Arbeit/WebSites')
  })
})

describe('runSteps', () => {
  it('undoes what went through when a step fails', async () => {
    const log: string[] = []
    const step = (name: string, fail = false) => ({
      text: name,
      run: async () => {
        if (fail) throw new Error('kaputt')
        log.push(`run ${name}`)
      },
      undo: async () => void log.push(`undo ${name}`),
    })
    await expect(runSteps([step('a'), step('b'), step('c', true)])).rejects.toThrow('c: kaputt. Alles davor ist zurückgebaut.')
    expect(log).toEqual(['run a', 'run b', 'undo c', 'undo b', 'undo a'])
  })
})

describe('moveFolder', () => {
  it('renames on the same drive and moves back on undo', async () => {
    mkdirSync(from, { recursive: true })
    writeFileSync(join(from, 'a.txt'), 'a')
    mkdirSync(join(to, '..'), { recursive: true })
    const moved = await moveFolder(from, to)
    expect(moved.copied).toBe(false)
    expect(readFileSync(join(to, 'a.txt'), 'utf8')).toBe('a')
    await moved.undo()
    expect(readFileSync(join(from, 'a.txt'), 'utf8')).toBe('a')
    expect(existsSync(to)).toBe(false)
  })
})
