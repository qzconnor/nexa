import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeProjectKey, type ClaudePaths, type CodexPaths } from './cli-files'
import { moveFolder, planCliRelocation, remapCodexProjects, runSteps } from './project-relocate'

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
    expect(readFileSync(join(own, 'memory', 'A.md'), 'utf8')).toBe('alt A')
    expect(plan.skipped).toHaveLength(1)
    expect(lastLine(join(target, 'alt.jsonl'))).toMatchObject({ type: 'relocated', relocatedCwd: to })
    // The session that was there already goes on where it was.
    expect(readFileSync(join(target, 'neu.jsonl'), 'utf8')).toBe(transcript(to))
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
