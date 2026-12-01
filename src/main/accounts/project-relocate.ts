import { cp, mkdir, open, readdir, readFile, rename, rm, rmdir, stat, truncate, appendFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { folderKey, inFolder, movedPath } from '@shared/folders'
import { isPlainObject } from '@shared/utils'
import { writeJsonAtomic } from '../lib/json-file'
import { claudeProjectKey, type ClaudePaths, type CodexPaths } from './cli-files'

/**
 * What the CLIs keep of a folder that moves (`project_relocate`): Claude Code's project folders with
 * their transcripts and memory, named after the folder, its entries in `.claude.json`, and the trust of
 * Codex in `config.toml`. Planned first (the dry run shows the plan), then done step by step; a step
 * failing undoes those before it. Codex finds its threads by their id, Antigravity CLI keeps no paths:
 * both stay as they are.
 */

type Json = Record<string, unknown>

/** One change: in words for the plan, how it's made and how it's undone. */
interface Step {
  text: string
  run(): Promise<void>
  undo(): Promise<void>
}

export interface CliFolders {
  claude: readonly ClaudePaths[]
  codex: readonly CodexPaths[]
}

export interface CliRelocationPlan {
  /** What it changes, a line each. */
  lines: string[]
  /** What it leaves, and why. */
  skipped: string[]
  /** Where a transcript of Claude Code lies once its project folder moved; null for one that stays. */
  movedFile(path: string): string | null
  /** Makes the changes; what went through is undone before the error comes. */
  apply(): Promise<{ undo(): Promise<void> }>
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'])

/**
 * Renames, trying again for a few seconds: on Windows a virus scanner or the search index holds a
 * file for a moment, and a process that just ended lets go of its folder a little later.
 */
export async function renameRetrying(from: string, to: string, tries = 6): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rename(from, to)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (attempt >= tries || !RETRY_CODES.has(code)) throw error
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt))
    }
  }
}

/** The working directory the transcripts of a Claude Code project folder name, from the first that does. */
async function folderCwd(dir: string): Promise<string | null> {
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith('.jsonl'))
  for (const name of names) {
    const handle = await open(join(dir, name), 'r').catch(() => null)
    if (!handle) continue
    try {
      const buffer = Buffer.alloc(64 * 1024)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      const match = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(buffer.toString('utf8', 0, bytesRead))
      if (match) return JSON.parse(`"${match[1]}"`) as string
    } catch {
      // Unreadable or cut off in the middle of a value: the next one.
    } finally {
      await handle.close()
    }
  }
  return null
}

/** Appends a line on a line of its own; the size before, for undoing it. */
async function appendLine(file: string, line: string): Promise<number> {
  const size = (await stat(file)).size
  let ending = ''
  if (size > 0) {
    const handle = await open(file, 'r')
    try {
      const last = Buffer.alloc(1)
      await handle.read(last, 0, 1, size - 1)
      ending = last[0] === 0x0a ? '' : '\n'
    } finally {
      await handle.close()
    }
  }
  await appendFile(file, `${ending}${line}\n`, 'utf8')
  return size
}

interface DirMove {
  source: string
  target: string
  /** The working directory its sessions go on in. */
  cwd: string
}

/** Claude Code's project folders of `from` and the folders in it, and where they go. */
async function claudeDirMoves(projectsDir: string, from: string, to: string, skipped: string[]): Promise<DirMove[]> {
  const own = claudeProjectKey(from)
  const entries = await readdir(projectsDir, { withFileTypes: true }).catch(() => [])
  const moves: DirMove[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || (entry.name !== own && !entry.name.startsWith(`${own}-`))) continue
    const source = join(projectsDir, entry.name)
    const cwd = await folderCwd(source)
    // A folder whose name only looks alike (`app-old` next to `app`): its transcripts say where it works.
    if (cwd !== null && !inFolder(cwd, from)) continue
    if (cwd === null && entry.name !== own) {
      skipped.push(`Claude-Code-Ordner „${entry.name}“: ohne Transkript nicht klar, zu welchem Ordner er gehört`)
      continue
    }
    const next = cwd === null ? to : (movedPath(cwd, from, to) ?? to)
    const target = join(projectsDir, claudeProjectKey(next))
    if (folderKey(target) === folderKey(source)) continue
    moves.push({ source, target, cwd: next })
  }
  return moves
}

/** Moves a Claude Code project folder (into one that is there already: what isn't there yet). */
function claudeDirStep(move: DirMove, skipped: string[]): Step {
  const moved: [from: string, to: string][] = []
  const appended: [file: string, size: number][] = []
  let removedSource = false
  return {
    text: `Claude Code: „${basename(move.source)}“ → „${basename(move.target)}“ (Transkripte und Memory)`,
    async run() {
      if (!(await exists(move.target))) {
        await renameRetrying(move.source, move.target)
        moved.push([move.source, move.target])
      } else {
        for (const name of await readdir(move.source)) {
          const from = join(move.source, name)
          const into = join(move.target, name)
          if (!(await exists(into))) {
            await renameRetrying(from, into)
            moved.push([from, into])
            continue
          }
          // Both have a memory: its files that the target lacks go over, the others stay.
          if (name === 'memory' && (await stat(from)).isDirectory()) {
            for (const file of await readdir(from)) {
              if (await exists(join(into, file))) skipped.push(`Memory „${file}“ gibt es in „${basename(move.target)}“ schon, das alte bleibt in „${basename(move.source)}“`)
              else {
                await renameRetrying(join(from, file), join(into, file))
                moved.push([join(from, file), join(into, file)])
              }
            }
          } else {
            skipped.push(`„${name}“ gibt es in „${basename(move.target)}“ schon, es bleibt in „${basename(move.source)}“`)
          }
        }
        await rmdir(join(move.source, 'memory')).catch(() => undefined)
        removedSource = await rmdir(move.source).then(
          () => true,
          () => false,
        )
      }
      const madeTarget = moved.some(([from]) => from === move.source)
      // Claude Code goes on with each session in the new folder (as after `/cd`).
      for (const name of await readdir(move.target)) {
        if (!name.endsWith('.jsonl')) continue
        const file = join(move.target, name)
        if (!madeTarget && !moved.some(([, to]) => to === file)) continue
        const size = await appendLine(file, JSON.stringify({ type: 'relocated', sessionId: name.slice(0, -'.jsonl'.length), relocatedCwd: move.cwd }))
        appended.push([file, size])
      }
    },
    async undo() {
      for (const [file, size] of appended.reverse()) await truncate(file, size).catch(() => undefined)
      if (removedSource) await mkdir(move.source, { recursive: true }).catch(() => undefined)
      for (const [from, to] of moved.reverse()) {
        // The source folder (or its memory) went once it was empty.
        await mkdir(dirname(from), { recursive: true }).catch(() => undefined)
        await renameRetrying(to, from)
      }
    },
  }
}

/** The keys of `.claude.json` (forward slashes, as Claude Code writes them) for folders that move. */
function claudeConfigStep(file: string, config: Json, from: string, to: string, skipped: string[]): Step | null {
  const projects = isPlainObject(config.projects) ? config.projects : {}
  const keys = new Map<string, string>()
  for (const key of Object.keys(projects)) {
    const moved = movedPath(key, from, to)
    if (!moved) continue
    const next = moved.replaceAll('\\', '/')
    if (Object.keys(projects).some((k) => k !== key && folderKey(k) === folderKey(next))) {
      skipped.push(`.claude.json: „${next}“ hat schon einen Eintrag, „${key}“ bleibt`)
      continue
    }
    keys.set(key, next)
  }
  const repos = isPlainObject(config.githubRepoPaths) ? config.githubRepoPaths : {}
  const repoPaths = Object.values(repos).some((paths) => Array.isArray(paths) && paths.some((p) => typeof p === 'string' && movedPath(p, from, to)))
  if (!keys.size && !repoPaths) return null
  const remap = async (map: (key: string) => string | null, paths: (path: string) => string | null) => {
    const fresh = JSON.parse(await readFile(file, 'utf8')) as Json
    if (isPlainObject(fresh.projects)) {
      const next: Json = {}
      for (const [key, value] of Object.entries(fresh.projects)) next[map(key) ?? key] = value
      fresh.projects = next
    }
    if (isPlainObject(fresh.githubRepoPaths)) {
      for (const [repo, list] of Object.entries(fresh.githubRepoPaths)) {
        if (Array.isArray(list)) fresh.githubRepoPaths[repo] = list.map((p) => (typeof p === 'string' ? (paths(p) ?? p) : p))
      }
    }
    await writeJsonAtomic(file, fresh)
  }
  const back = new Map([...keys].map(([old, next]) => [folderKey(next), old]))
  return {
    text: `.claude.json: ${keys.size === 1 ? 'ein Projekteintrag' : `${keys.size} Projekteinträge`}${repoPaths ? ' und die Pfade der GitHub-Repos' : ''} (${file})`,
    run: () => remap(
      (key) => keys.get(key) ?? null,
      (path) => movedPath(path, from, to),
    ),
    undo: () => remap(
      (key) => back.get(folderKey(key)) ?? null,
      (path) => movedPath(path, to, from),
    ),
  }
}

const TOML_PROJECT = /^(\s*)\[projects\.(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\](.*)$/gm

/** `config.toml` with the `[projects."…"]` headers that `map` gives another path, quoted as they were. */
export function remapCodexProjects(text: string, map: (path: string) => string | null): string {
  const taken = new Set<string>()
  for (const match of text.matchAll(TOML_PROJECT)) taken.add(folderKey(tomlPath(match[2], match[3])))
  return text.replace(TOML_PROJECT, (line, indent: string, basic: string | undefined, literal: string | undefined, rest: string) => {
    const next = map(tomlPath(basic, literal))
    if (!next || taken.has(folderKey(next))) return line
    const quoted = literal !== undefined && !next.includes("'") ? `'${next}'` : JSON.stringify(next)
    return `${indent}[projects.${quoted}]${rest}`
  })
}

/** The path of a header: a basic string with its escapes (`\\`), or a literal one as it stands. */
function tomlPath(basic: string | undefined, literal: string | undefined): string {
  if (basic === undefined) return literal ?? ''
  try {
    return JSON.parse(`"${basic}"`) as string
  } catch {
    return basic
  }
}

function codexConfigStep(file: string, text: string, from: string, to: string): Step | null {
  const moved = (path: string) => movedPath(path, from, to)
  const next = remapCodexProjects(text, moved)
  if (next === text) return null
  const count = [...text.matchAll(TOML_PROJECT)].filter((m) => moved(tomlPath(m[2], m[3]))).length
  return {
    text: `Codex: ${count === 1 ? 'eine Vertrauensfreigabe' : `${count} Vertrauensfreigaben`} in ${file}`,
    run: async () => writeFile(file, remapCodexProjects(await readFile(file, 'utf8'), moved), 'utf8'),
    undo: async () => writeFile(file, remapCodexProjects(await readFile(file, 'utf8'), (path) => movedPath(path, to, from)), 'utf8'),
  }
}

/** Runs the steps in order; one failing undoes those before it, last first, and its error comes. */
export async function runSteps(steps: readonly Step[]): Promise<{ undo(): Promise<void> }> {
  const done: Step[] = []
  const undo = async () => {
    const failed: string[] = []
    for (const step of [...done].reverse()) await step.undo().catch((error: unknown) => failed.push(`${step.text}: ${error instanceof Error ? error.message : String(error)}`))
    if (failed.length) throw new Error(`Nicht alles ließ sich zurückbauen:\n${failed.join('\n')}`)
  }
  for (const step of steps) {
    try {
      await step.run()
      done.push(step)
    } catch (error) {
      // Half of it may have happened: that half too.
      await step.undo().catch(() => undefined)
      const reason = error instanceof Error ? error.message : String(error)
      try {
        await undo()
      } catch (rollback) {
        throw new Error(`${step.text}: ${reason}\n${(rollback as Error).message}`)
      }
      throw new Error(`${step.text}: ${reason}. Alles davor ist zurückgebaut.`)
    }
  }
  return { undo }
}

/** Plans what the CLIs' files need once the folder `from` is at `to`. */
export async function planCliRelocation(cli: CliFolders, from: string, to: string): Promise<CliRelocationPlan> {
  const skipped: string[] = []
  const steps: Step[] = []
  const dirMoves: DirMove[] = []
  const configs = new Set<string>()
  const dirs = new Set<string>()
  for (const paths of cli.claude) {
    if (!dirs.has(folderKey(paths.projectsDir))) {
      dirs.add(folderKey(paths.projectsDir))
      for (const move of await claudeDirMoves(paths.projectsDir, from, to, skipped)) {
        dirMoves.push(move)
        steps.push(claudeDirStep(move, skipped))
      }
    }
    if (configs.has(folderKey(paths.globalConfigFile))) continue
    configs.add(folderKey(paths.globalConfigFile))
    const config = await readFile(paths.globalConfigFile, 'utf8')
      .then((raw) => JSON.parse(raw) as unknown)
      .catch(() => null)
    const step = isPlainObject(config) ? claudeConfigStep(paths.globalConfigFile, config, from, to, skipped) : null
    if (step) steps.push(step)
  }
  for (const paths of cli.codex) {
    if (configs.has(folderKey(paths.configFile))) continue
    configs.add(folderKey(paths.configFile))
    const text = await readFile(paths.configFile, 'utf8').catch(() => null)
    const step = text === null ? null : codexConfigStep(paths.configFile, text, from, to)
    if (step) steps.push(step)
  }
  return {
    lines: steps.map((step) => step.text),
    skipped,
    movedFile: (path) => {
      for (const move of dirMoves) {
        const moved = movedPath(path, move.source, move.target)
        if (moved) return moved
      }
      return null
    },
    apply: () => runSteps(steps),
  }
}

/**
 * Moves a folder: renamed on the same drive (tried again while something holds it a moment), copied to
 * another one; the copy's source goes only with `removeSource`, once everything else went through.
 */
export async function moveFolder(from: string, to: string): Promise<{ copied: boolean; removeSource(): Promise<void>; undo(): Promise<void> }> {
  try {
    await renameRetrying(from, to)
    return { copied: false, removeSource: async () => {}, undo: () => renameRetrying(to, from) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
  }
  await cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true }).catch(async (error: unknown) => {
    await rm(to, { recursive: true, force: true }).catch(() => undefined)
    throw error
  })
  return {
    copied: true,
    removeSource: () => rm(from, { recursive: true, force: true, maxRetries: 5 }),
    undo: () => rm(to, { recursive: true, force: true, maxRetries: 5 }),
  }
}
