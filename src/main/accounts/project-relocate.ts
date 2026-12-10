import { cp, open, readdir, readFile, readlink, rm, stat, symlink, truncate, unlink, appendFile, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { childFolder, folderKey, inFolder, movedPath, pathSegments } from '@shared/folders'
import { isPlainObject } from '@shared/utils'
import { writeJsonAtomic } from '../lib/json-file'
import { replaceFolder } from '../lib/path-spelling'
import { emptyMergeLog, memoryLabel, mergeFolder, renameRetrying, undoMerge } from './claude-merge'
import { claudeKeyUnshortened, claudeProjectKey, MAX_PROJECT_KEY, type ClaudePaths, type CodexPaths } from './cli-files'

export { renameRetrying }

/**
 * What else keeps the path of a folder that moves (`project_relocate`): Claude Code's project folders
 * with their transcripts and memory, named after the folder, its entries in `.claude.json` with the
 * paths of MCP servers, the trust and MCP servers of Codex in `config.toml`, the projects' own
 * `.mcp.json` and `.claude/settings*.json`, and Git's `safe.directory` and `includeIf "gitdir:…"`.
 * Planned first (the dry run shows the plan), then done step by step; a step failing undoes those
 * before it. Codex finds its threads by their id, Antigravity CLI keeps no paths: both stay as they are.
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
  /** Git's global configs (`~/.gitconfig`, `~/.config/git/config`); none: Git's paths stay. */
  gitConfigs?: readonly string[]
  /** The home folder, for Git's `~/…`. */
  home?: string
  /** Where to look for junctions and symbolic links from outside into the folder, and how deep. */
  linkRoots?: readonly { path: string; depth: number }[]
}

export interface CliRelocationPlan {
  /** What it changes, a line each. */
  lines: string[]
  /** What it leaves, and why; conflicts of a merge come in while it runs. */
  skipped: string[]
  /** What to tell afterwards: what has to start anew to see the new paths. */
  notes: string[]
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
const isDirectory = (path: string) =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  )

/** Windows tells names apart without regard to case, Claude Code's folders there too. */
const caseless = (path: string) => /^(?:[a-z]:|\\\\|\/\/)/i.test(path)

/** Folders not looked into for a project's folders and files. */
const SKIP = new Set(['node_modules', '.git'])

/** The working directories the transcripts of a Claude Code project folder name, at their start and end (`relocated`). */
async function transcriptCwds(dir: string): Promise<string[]> {
  const found = new Set<string>()
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith('.jsonl')).slice(0, 50)
  const chunk = 64 * 1024
  for (const name of names) {
    const handle = await open(join(dir, name), 'r').catch(() => null)
    if (!handle) continue
    try {
      const { size } = await handle.stat()
      for (const at of new Set([0, Math.max(0, size - chunk)])) {
        const buffer = Buffer.alloc(Math.min(chunk, size))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, at)
        for (const match of buffer.toString('utf8', 0, bytesRead).matchAll(/"(?:cwd|relocatedCwd)":"((?:[^"\\]|\\.)*)"/g)) {
          try {
            found.add(JSON.parse(`"${match[1]}"`) as string)
          } catch {
            // Cut off in the middle of an escape.
          }
        }
      }
    } catch {
      // Unreadable: the next one.
    } finally {
      await handle.close()
    }
  }
  return [...found]
}

/**
 * The folder in `from` whose Claude Code folder is `name`, looked for where the folder is now (`tree`:
 * `from` before the move, `to` once it is there) and only in folders whose name begins it. The name
 * can't be turned back into a path (`Haus Slaveevo` and `Haus-Slaveevo` give the same), the folders can.
 */
async function folderByKey(name: string, from: string, tree: string, fold: (text: string) => string): Promise<string | null> {
  const want = fold(name)
  const shortened = name.length > MAX_PROJECT_KEY
  const head = want.slice(0, MAX_PROJECT_KEY)
  let level = [{ real: tree, path: from }]
  for (let depth = 0; depth < 12 && level.length; depth++) {
    const next: typeof level = []
    for (const dir of level) {
      for (const entry of await readdir(dir.real, { withFileTypes: true }).catch(() => [])) {
        if (!entry.isDirectory() || SKIP.has(entry.name)) continue
        const path = childFolder(dir.path, entry.name)
        if (fold(claudeProjectKey(path)) === want) return path
        const raw = fold(claudeKeyUnshortened(path))
        if (want.startsWith(`${raw}-`) || (shortened && (raw.length < MAX_PROJECT_KEY ? head.startsWith(raw) : raw.startsWith(head)))) {
          next.push({ real: join(dir.real, entry.name), path })
        }
      }
    }
    level = next
  }
  return null
}

interface DirMove {
  source: string
  target: string
  /** The working directory its sessions go on in. */
  cwd: string
  /** The one they worked in before. */
  oldCwd: string
}


/**
 * Claude Code's project folders of `from` and of the folders in it, and where they go. Every folder
 * whose name begins with that of `from` is a candidate; it is one of them when a folder in `from` has
 * its name, or else when its transcripts name one. Names compared as the system does (on Windows
 * without case: `c--Users-…` from a lower case drive letter is the same folder).
 */
async function claudeDirMoves(projectsDir: string, from: string, to: string, skipped: string[]): Promise<DirMove[]> {
  const fold = caseless(from) ? (text: string) => text.toLowerCase() : (text: string) => text
  const own = fold(claudeProjectKey(from))
  const ownRaw = fold(claudeKeyUnshortened(from))
  const prefix = ownRaw.length >= MAX_PROJECT_KEY ? ownRaw.slice(0, MAX_PROJECT_KEY) : `${ownRaw}-`
  const entries = (await readdir(projectsDir, { withFileTypes: true }).catch(() => [])).filter(
    (entry) => entry.isDirectory() && (fold(entry.name) === own || fold(entry.name).startsWith(prefix)),
  )
  if (!entries.length) return []
  const tree = (await isDirectory(from)) ? from : (await isDirectory(to)) ? to : null
  const moves: DirMove[] = []
  for (const entry of entries) {
    const source = join(projectsDir, entry.name)
    let cwd = fold(entry.name) === own ? from : tree ? await folderByKey(entry.name, from, tree, fold) : null
    if (cwd === null) {
      // A folder gone since, or one outside of the same name (`app-alt` beside `app`): the transcripts tell.
      const named = (await transcriptCwds(source)).filter((path) => fold(claudeProjectKey(path)) === fold(entry.name))
      if (named.length && !named.some((path) => inFolder(path, from))) continue
      cwd = named.find((path) => inFolder(path, from)) ?? null
    }
    if (cwd === null) {
      skipped.push(`Claude-Code-Ordner „${entry.name}“: Kein Ordner in \`${from}\` hat seinen Namen, und seine Transkripte nennen keinen. Er bleibt.`)
      continue
    }
    const next = movedPath(cwd, from, to) ?? to
    const target = join(projectsDir, claudeProjectKey(next))
    if (target === source) continue
    moves.push({ source, target, cwd: next, oldCwd: cwd })
  }
  return moves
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

/**
 * Moves a Claude Code project folder: renamed, or brought into the one there already file by file
 * (claude-merge.ts), with what both have differently reported. Only the case changed (Windows): renamed.
 */
function claudeDirStep(move: DirMove, merging: boolean, skipped: string[], notes: string[]): Step {
  const sameDir = folderKey(move.source) === folderKey(move.target)
  let log = emptyMergeLog()
  let renamed = false
  let appended: [file: string, size: number][] = []
  return {
    text: `Claude Code: „${basename(move.source)}“ → „${basename(move.target)}“ (Transkripte und Memory${merging && !sameDir ? ', mit dem Ordner dort zusammengeführt' : ''})`,
    async run() {
      if (sameDir || !(await exists(move.target))) {
        await renameRetrying(move.source, move.target)
        renamed = true
      } else {
        await mergeFolder(move.source, move.target, log, { label: memoryLabel(move.oldCwd) })
        for (const conflict of log.conflicts) {
          skipped.push(`Konflikt: „${conflict}“ liegt mit anderem Inhalt auch in „${basename(move.target)}“ und bleibt in „${basename(move.source)}“`)
        }
        for (const [file, name] of log.renamed) {
          notes.push(`Memory: „${file}“ gibt es in „${basename(move.target)}“ mit anderem Inhalt; mitgenommen als „${name}“, im Index MEMORY.md eingetragen`)
        }
      }
      // Claude Code goes on with each session in the new folder (as after `/cd`).
      for (const name of await readdir(move.target)) {
        if (!name.endsWith('.jsonl')) continue
        const file = join(move.target, name)
        if (!renamed && !log.moved.some(([, to]) => to === file)) continue
        const size = await appendLine(file, JSON.stringify({ type: 'relocated', sessionId: name.slice(0, -'.jsonl'.length), relocatedCwd: move.cwd }))
        appended.push([file, size])
      }
    },
    async undo() {
      for (const [file, size] of appended.reverse()) await truncate(file, size).catch(() => undefined)
      appended = []
      if (renamed) await renameRetrying(move.target, move.source)
      else await undoMerge(log)
      renamed = false
      log = emptyMergeLog()
    },
  }
}

/** The strings of an MCP server's entry (`command`, `args`, `cwd`, `env` …) as `map` gives them. */
function remapStrings(value: unknown, map: (text: string) => string): unknown {
  if (typeof value === 'string') return map(value)
  if (Array.isArray(value)) return value.map((v) => remapStrings(v, map))
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, remapStrings(v, map)]))
  return value
}

/** The MCP servers of a `.claude.json`: the user's, and each project's. */
function serverLists(config: Json): Json[] {
  const lists: Json[] = []
  if (isPlainObject(config.mcpServers)) lists.push(config.mcpServers)
  if (isPlainObject(config.projects)) {
    for (const project of Object.values(config.projects)) if (isPlainObject(project) && isPlainObject(project.mcpServers)) lists.push(project.mcpServers)
  }
  return lists
}

/** The keys of `.claude.json` (forward slashes, as Claude Code writes them) for folders that move, and the paths in its MCP servers. */
function claudeConfigStep(file: string, config: Json, from: string, to: string, skipped: string[], notes: string[]): Step | null {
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
  const servers = serverLists(config).flatMap((list) =>
    Object.entries(list)
      .filter(([, server]) => JSON.stringify(remapStrings(server, (text) => replaceFolder(text, from, to))) !== JSON.stringify(server))
      .map(([name]) => name),
  )
  if (!keys.size && !repoPaths && !servers.length) return null
  if (servers.length) {
    notes.push(
      `MCP-Server mit neuen Pfaden (${[...new Set(servers)].join(', ')}): Laufende CLIs haben sie noch mit den alten gestartet; sie bekommen die neuen erst mit einem Neustart (nexa_reload, oder der Chat startet seine CLI neu).`,
    )
  }
  const remap = async (map: (key: string) => string | null, paths: (path: string) => string | null, text: (value: string) => string) => {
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
    for (const list of serverLists(fresh)) for (const name of Object.keys(list)) list[name] = remapStrings(list[name], text)
    await writeJsonAtomic(file, fresh)
  }
  const back = new Map([...keys].map(([old, next]) => [folderKey(next), old]))
  const parts = [
    ...(keys.size ? [keys.size === 1 ? 'ein Projekteintrag' : `${keys.size} Projekteinträge`] : []),
    ...(repoPaths ? ['die Pfade der GitHub-Repos'] : []),
    ...(servers.length ? [`die Pfade von ${servers.length === 1 ? 'einem MCP-Server' : `${servers.length} MCP-Servern`}`] : []),
  ]
  return {
    text: `.claude.json: ${parts.join(', ')} (${file})`,
    run: () =>
      remap(
        (key) => keys.get(key) ?? null,
        (path) => movedPath(path, from, to),
        (value) => replaceFolder(value, from, to),
      ),
    undo: () =>
      remap(
        (key) => back.get(folderKey(key)) ?? null,
        (path) => movedPath(path, to, from),
        (value) => replaceFolder(value, to, from),
      ),
  }
}

/** A project's own files that name folders: its MCP servers and the settings of Claude Code. */
const PROJECT_FILES = ['.mcp.json', join('.claude', 'settings.json'), join('.claude', 'settings.local.json')]

/** Those of them below `tree` (up to a few levels) that name `from`, relative to it. */
async function projectFiles(tree: string, from: string, to: string): Promise<string[]> {
  const found: string[] = []
  let level = [tree]
  for (let depth = 0; depth < 4 && level.length; depth++) {
    const next: string[] = []
    for (const dir of level) {
      for (const name of PROJECT_FILES) {
        const text = await readFile(join(dir, name), 'utf8').catch(() => null)
        if (text !== null && replaceFolder(text, from, to) !== text) found.push(relative(tree, join(dir, name)))
      }
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.isDirectory() && !SKIP.has(entry.name)) next.push(join(dir, entry.name))
      }
    }
    level = next
  }
  return found
}

/** The paths in the projects' files, where they lie once the folder moved (at `to`). */
function projectFilesStep(files: readonly string[], from: string, to: string, notes: string[]): Step {
  let written: [file: string, text: string][] = []
  if (files.some((file) => basename(file) === '.mcp.json')) {
    notes.push('`.mcp.json` mit neuen Pfaden: Laufende CLIs in diesen Projekten starten ihre MCP-Server erst nach einem Neustart neu (nexa_reload).')
  }
  return {
    text: `Pfade in ${files.length === 1 ? 'einer Datei' : `${files.length} Dateien`} der Projekte: ${files.map((file) => `\`${file}\``).join(', ')}`,
    async run() {
      for (const rel of files) {
        const file = (await exists(join(to, rel))) ? join(to, rel) : join(from, rel)
        const text = await readFile(file, 'utf8')
        const next = replaceFolder(text, from, to)
        if (next === text) continue
        await writeFile(file, next, 'utf8')
        written.push([file, text])
      }
    },
    async undo() {
      for (const [file, text] of written.reverse()) await writeFile(file, text, 'utf8')
      written = []
    },
  }
}

const TOML_PROJECT = /^(\s*)\[projects\.(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\](.*)$/gm

/** `config.toml` with the `[projects."…"]` headers that `map` gives another path, quoted as they were. */
export function remapCodexProjects(text: string, map: (path: string) => string | null): string {
  const taken = new Set<string>()
  for (const match of text.matchAll(TOML_PROJECT)) taken.add(folderKey(tomlPath(match[2], match[3])))
  return text.replace(TOML_PROJECT, (line, indent: string, basic: string | undefined, literal: string | undefined, rest: string) => {
    const path = tomlPath(basic, literal)
    const next = map(path)
    // Another entry for the new folder wins; the entry's own (only its case changes) doesn't count.
    if (!next || next === path || (taken.has(folderKey(next)) && folderKey(next) !== folderKey(path))) return line
    const quoted = literal !== undefined && !next.includes("'") ? `'${next}'` : JSON.stringify(next)
    return `${indent}[projects.${quoted}]${rest}`
  })
}

/** `config.toml` with the lines of its `[mcp_servers.…]` tables (command, args, cwd, env) as `map` gives them. */
export function remapCodexServers(text: string, map: (line: string) => string): string {
  let inside = false
  return text
    .split('\n')
    .map((line) => {
      const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?\r?$/.exec(line)
      if (header) {
        inside = /^mcp_servers\./.test(header[1]!)
        return line
      }
      return inside ? map(line) : line
    })
    .join('\n')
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

function codexConfigStep(file: string, text: string, from: string, to: string, notes: string[]): Step | null {
  const moved = (path: string) => movedPath(path, from, to)
  const change = (raw: string, there: (path: string) => string | null, a: string, b: string) => remapCodexServers(remapCodexProjects(raw, there), (line) => replaceFolder(line, a, b))
  const next = change(text, moved, from, to)
  if (next === text) return null
  const count = [...text.matchAll(TOML_PROJECT)].filter((m) => moved(tomlPath(m[2], m[3]))).length
  const servers = remapCodexServers(text, (line) => replaceFolder(line, from, to)) !== text
  if (servers) notes.push('MCP-Server von Codex mit neuen Pfaden: Sie gelten für Threads, die danach starten.')
  const parts = [...(count ? [count === 1 ? 'eine Vertrauensfreigabe' : `${count} Vertrauensfreigaben`] : []), ...(servers ? ['die Pfade von MCP-Servern'] : [])]
  return {
    text: `Codex: ${parts.join(' und ')} in ${file}`,
    run: async () => writeFile(file, change(await readFile(file, 'utf8'), moved, from, to), 'utf8'),
    undo: async () => writeFile(file, change(await readFile(file, 'utf8'), (path) => movedPath(path, to, from), to, from), 'utf8'),
  }
}

/** The folder as Git writes one in the home folder (`~/Projekte/app`); null outside of it. */
function tildePath(path: string, home: string): string | null {
  if (!inFolder(path, home)) return null
  return ['~', ...pathSegments(path).slice(pathSegments(home).length)].join('/')
}

/**
 * A global Git config with the folders of `safe.directory` and of `[includeIf "gitdir:…"]` (and the file
 * it includes) moved, written as they were (`C:/…`, `~/…`).
 */
export function remapGitConfig(text: string, from: string, to: string, home: string): string {
  const fromTilde = tildePath(from, home)
  const toTilde = tildePath(to, home)
  const map = (line: string) => {
    const next = replaceFolder(line, from, to)
    return fromTilde ? replaceFolder(next, fromTilde, toTilde ?? to.replaceAll('\\', '/')) : next
  }
  let section = ''
  return text
    .split('\n')
    .map((line) => {
      const header = /^\s*\[([^\]]*)\]/.exec(line)
      if (header) {
        section = header[1]!.trim().toLowerCase()
        return section.startsWith('includeif') ? map(line) : line
      }
      if (section === 'safe' && /^\s*directory\s*=/i.test(line)) return map(line)
      if (section.startsWith('includeif') && /^\s*path\s*=/i.test(line)) return map(line)
      return line
    })
    .join('\n')
}

function gitConfigStep(file: string, text: string, from: string, to: string, home: string): Step | null {
  const next = remapGitConfig(text, from, to, home)
  if (next === text) return null
  let before: string | null = null
  return {
    text: `Git: \`safe.directory\` und \`includeIf\` in ${file}`,
    async run() {
      const current = await readFile(file, 'utf8')
      await writeFile(file, remapGitConfig(current, from, to, home), 'utf8')
      before = current
    },
    async undo() {
      if (before !== null) await writeFile(file, before, 'utf8')
      before = null
    },
  }
}

/** A junction or symbolic link and the path it points at. */
export interface FolderLink {
  link: string
  target: string
}

/**
 * The junctions and symbolic links below `roots` (outside of `from`, up to each root's depth) that point
 * into `from`: they break once it moves. A link isn't followed; what takes long is cut short (`limit`
 * folders, a few seconds), since the folders looked through are big ones like `%APPDATA%`.
 */
export async function linksInto(roots: readonly { path: string; depth: number }[], from: string, limit = 30_000): Promise<FolderLink[]> {
  const found: FolderLink[] = []
  const seen = new Set<string>()
  const until = Date.now() + 5_000
  let visited = 0
  for (const root of roots) {
    let level = [root.path]
    for (let depth = 0; depth <= root.depth && level.length; depth++) {
      const next: string[] = []
      for (const dir of level) {
        if (seen.has(folderKey(dir)) || inFolder(dir, from)) continue
        seen.add(folderKey(dir))
        if (++visited > limit || Date.now() > until) return found
        for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
          const path = join(dir, entry.name)
          if (entry.isSymbolicLink()) {
            const raw = await readlink(path).catch(() => null)
            // Windows may name it as `\\?\C:\…`.
            const target = raw ? resolve(dir, raw.replace(/^\\\\\?\\/, '')) : null
            if (target && inFolder(target, from) && !inFolder(path, from)) found.push({ link: path, target })
          } else if (entry.isDirectory() && !SKIP.has(entry.name)) next.push(path)
        }
      }
      level = next
    }
  }
  return found
}

/**
 * The links from outside pointing into the folder, set anew to where it is now: a junction for a
 * folder (as Windows makes them without rights), a symbolic link for a file. One that can't be set
 * again keeps its old target and is named; the move goes on.
 */
function linksStep(links: readonly FolderLink[], from: string, to: string, notes: string[]): Step {
  let done: { link: string; old: string; type: 'junction' | 'file' }[] = []
  const set = async (link: string, target: string, type: 'junction' | 'file') => {
    await unlink(link)
    await symlink(target, link, type)
  }
  return {
    text: `Verknüpfungen von außen in den Ordner neu setzen: ${links.map((l) => `\`${l.link}\``).join(', ')}`,
    async run() {
      for (const { link, target } of links) {
        const next = movedPath(target, from, to)
        if (!next) continue
        const type = (await isDirectory(next)) ? 'junction' : 'file'
        try {
          await set(link, next, type)
          done.push({ link, old: target, type })
        } catch (error) {
          await symlink(target, link, type).catch(() => undefined)
          notes.push(`Die Verknüpfung \`${link}\` zeigt weiter auf \`${target}\`: ${error instanceof Error ? error.message : String(error)}. Setz sie selbst neu auf \`${next}\`.`)
        }
      }
    },
    async undo() {
      for (const { link, old, type } of done.reverse()) await set(link, old, type).catch(() => undefined)
      done = []
    },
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
  const notes: string[] = []
  const steps: Step[] = []
  const dirMoves: DirMove[] = []
  const configs = new Set<string>()
  const dirs = new Set<string>()
  for (const paths of cli.claude) {
    if (!dirs.has(folderKey(paths.projectsDir))) {
      dirs.add(folderKey(paths.projectsDir))
      const moves = await claudeDirMoves(paths.projectsDir, from, to, skipped)
      for (const move of moves) {
        dirMoves.push(move)
        // Another folder that goes there too, or one that is there already: merged.
        const merging = moves.some((other) => other !== move && folderKey(other.target) === folderKey(move.target)) || (await exists(move.target))
        steps.push(claudeDirStep(move, merging, skipped, notes))
      }
    }
    if (configs.has(folderKey(paths.globalConfigFile))) continue
    configs.add(folderKey(paths.globalConfigFile))
    const config = await readFile(paths.globalConfigFile, 'utf8')
      .then((raw) => JSON.parse(raw) as unknown)
      .catch(() => null)
    const step = isPlainObject(config) ? claudeConfigStep(paths.globalConfigFile, config, from, to, skipped, notes) : null
    if (step) steps.push(step)
  }
  for (const paths of cli.codex) {
    if (configs.has(folderKey(paths.configFile))) continue
    configs.add(folderKey(paths.configFile))
    const text = await readFile(paths.configFile, 'utf8').catch(() => null)
    const step = text === null ? null : codexConfigStep(paths.configFile, text, from, to, notes)
    if (step) steps.push(step)
  }
  const tree = (await isDirectory(from)) ? from : (await isDirectory(to)) ? to : null
  const files = tree ? await projectFiles(tree, from, to) : []
  if (files.length) steps.push(projectFilesStep(files, from, to, notes))
  // Only the case changes: a link finds the folder anyway.
  const links = folderKey(from) === folderKey(to) ? [] : await linksInto(cli.linkRoots ?? [], from)
  if (links.length) steps.push(linksStep(links, from, to, notes))
  for (const file of cli.gitConfigs ?? []) {
    if (configs.has(folderKey(file))) continue
    configs.add(folderKey(file))
    const text = await readFile(file, 'utf8').catch(() => null)
    const step = text === null ? null : gitConfigStep(file, text, from, to, cli.home ?? '')
    if (step) steps.push(step)
  }
  return {
    lines: steps.map((step) => step.text),
    skipped,
    notes,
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
