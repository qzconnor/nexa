import { execFile } from 'node:child_process'
import { open, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { folderKey, inFolder, movedPath, parentFolder } from '@shared/folders'
import { replaceFolder } from './path-spelling'

const run = promisify(execFile)

/**
 * The Git repositories in a folder that moved, and what ties them to folders elsewhere: worktrees know
 * their main repository by its path, and it knows them by theirs (`.git/worktrees/<name>/gitdir`).
 * `git worktree repair` mends both sides once the paths are right again.
 */

/** Folders not looked into: they hold no repositories of the user's. */
const SKIP = new Set(['node_modules', '.git'])

export interface Repo {
  path: string
  /** A linked worktree (`.git` is a file): the `.git` folder of its main repository. */
  mainGitDir: string | null
}

/** The repository `dir` is, if it is one: a main repository, or a linked worktree with its main's `.git`. */
async function repoAt(dir: string): Promise<Repo | null> {
  const git = await stat(join(dir, '.git')).catch(() => null)
  if (git?.isDirectory()) return { path: dir, mainGitDir: null }
  if (!git?.isFile()) return null
  const text = await readFile(join(dir, '.git'), 'utf8').catch(() => '')
  const gitdir = /^gitdir:\s*(.+?)\s*$/m.exec(text)?.[1]
  // A worktree's points into `<main>/.git/worktrees/<name>`; a submodule's into `.git/modules`.
  const target = gitdir ? (isAbsolute(gitdir) ? gitdir : resolve(dir, gitdir)) : null
  const worktree = target && /[\\/]worktrees[\\/][^\\/]+$/.test(target) ? dirname(dirname(target)) : null
  return { path: dir, mainGitDir: worktree }
}

/**
 * The repositories in `root` and up to `depth` levels below; `nested`: also those inside a repository
 * (the sites in a folder that is a repository itself), else not.
 */
export async function findRepos(root: string, depth = 4, nested = false): Promise<Repo[]> {
  const found: Repo[] = []
  let level = [root]
  for (let d = 0; d <= depth && level.length; d++) {
    const next: string[] = []
    for (const dir of level) {
      const repo = await repoAt(dir)
      if (repo) {
        found.push(repo)
        if (!nested) continue
      }
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.isDirectory() && !SKIP.has(entry.name)) next.push(join(dir, entry.name))
      }
    }
    level = next
  }
  return found
}

/** The repository a folder lies in (or is), looked for upwards; null outside of every one. */
export async function repoOf(path: string): Promise<Repo | null> {
  for (let dir: string | null = path, i = 0; dir && i < 64; dir = parentFolder(dir), i++) {
    const repo = await repoAt(dir)
    if (repo) return repo
  }
  return null
}

/** The worktrees a main repository knows (`.git/worktrees/*\/gitdir`), as paths of their folders. */
export async function worktreesOf(repo: string): Promise<string[]> {
  const dir = join(repo, '.git', 'worktrees')
  const paths: string[] = []
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const gitdir = await readFile(join(dir, name, 'gitdir'), 'utf8').catch(() => null)
    if (gitdir) paths.push(gitdir.trim().replace(/[\\/]\.git$/, ''))
  }
  return paths
}

const message = (error: unknown) => (error instanceof Error ? (error as Error & { stderr?: string }).stderr?.trim() || error.message : String(error))

/**
 * After `from` moved to `to`: `git worktree repair` for each repository now in `to` that has worktrees
 * (with their new paths, those that moved along included), and in each worktree in `to` whose main
 * repository stayed elsewhere. A line each for what it did or what failed.
 */
export async function repairWorktreesAfterMove(to: string, from: string): Promise<string[]> {
  const repos = await findRepos(to)
  const lines: string[] = []
  // Git writes the paths with long names: `C:\Users\runneradmin`, where `from` may say `RUNNER~1`.
  const [longFrom, longTo] = await Promise.all([longPath(from), longPath(to)])
  // Only the case changed: git finds everything on Windows, yet the files keep the old spelling.
  if (folderKey(from) === folderKey(to)) {
    const files = await respellWorktreeFiles(repos, from, to, longTo)
    if (files) lines.push(`Git: Pfade der Worktrees in neuer Schreibweise (${files === 1 ? '1 Datei' : `${files} Dateien`})`)
    return lines
  }
  const moved = (path: string) => movedPath(path, from, to) ?? movedPath(path, longFrom, longTo)
  const within = (path: string) => [from, to, longFrom, longTo].some((folder) => inFolder(path, folder))
  for (const repo of repos) {
    if (repo.mainGitDir === null) {
      const worktrees = await worktreesOf(repo.path)
      if (!worktrees.length) continue
      const paths = worktrees.map((path) => moved(path) ?? path)
      try {
        await run('git', ['-C', repo.path, 'worktree', 'repair', ...paths], { timeout: 30_000, windowsHide: true })
        lines.push(`git worktree repair in \`${repo.path}\`: ${paths.length === 1 ? '1 Worktree' : `${paths.length} Worktrees`} (${paths.map((p) => `\`${p}\``).join(', ')})`)
      } catch (error) {
        lines.push(`git worktree repair in \`${repo.path}\` schlug fehl: ${message(error)}`)
      }
      continue
    }
    // Its main repository moved along: that one's repair above mends it.
    if (within(repo.mainGitDir)) continue
    try {
      await run('git', ['-C', repo.path, 'worktree', 'repair'], { timeout: 30_000, windowsHide: true })
      lines.push(`git worktree repair im Worktree \`${repo.path}\` (Hauptrepo in \`${dirname(repo.mainGitDir)}\`)`)
    } catch (error) {
      lines.push(`git worktree repair im Worktree \`${repo.path}\` schlug fehl: ${message(error)}`)
    }
  }
  return lines
}

/**
 * `path` with long names (`C:\Users\runneradmin`, not `C:\Users\RUNNER~1`) as Windows spells them on
 * disk, as git writes paths into its files; for a folder that is gone (moved away), that of the nearest
 * folder above it that is there, with the rest as given.
 */
export async function longPath(path: string): Promise<string> {
  const real = await realpath(path).catch(() => null)
  if (real) return real
  const parent = parentFolder(path)
  return parent ? join(await longPath(parent), basename(path)) : path
}

/**
 * The files that tie worktrees to their main repository, with `from` written as `to` (a change of case
 * only): a worktree's `.git` in `to`, and the main's `.git/worktrees/<name>/gitdir` for each worktree
 * in `to`. `longTo`: `to` with long names, as git writes it (any case of it matches). How many were
 * written.
 */
async function respellWorktreeFiles(repos: readonly Repo[], from: string, to: string, longTo: string): Promise<number> {
  const files = new Set<string>()
  for (const repo of repos) {
    if (repo.mainGitDir === null) {
      const dir = join(repo.path, '.git', 'worktrees')
      for (const name of await readdir(dir).catch(() => [] as string[])) files.add(join(dir, name, 'gitdir'))
      continue
    }
    files.add(join(repo.path, '.git'))
    // The main repository elsewhere names this worktree too.
    for (const name of await readdir(join(repo.mainGitDir, 'worktrees')).catch(() => [] as string[])) files.add(join(repo.mainGitDir, 'worktrees', name, 'gitdir'))
  }
  let written = 0
  for (const file of files) {
    const text = await readFile(file, 'utf8').catch(() => null)
    if (text === null) continue
    // Without regard to case on Windows: the long form in the old spelling becomes the new one.
    const next = replaceFolder(replaceFolder(text, from, to), longTo, longTo)
    if (next === text) continue
    // Opened as it is: Git for Windows hides `.git`, and Windows refuses to write a hidden file anew.
    const handle = await open(file, 'r+')
    try {
      await handle.truncate(0)
      await handle.write(next, 0, 'utf8')
    } finally {
      await handle.close()
    }
    written++
  }
  return written
}

/** A repository's state: branch, changes, and its worktrees that git can't find; or why git failed. */
export interface RepoStatus {
  branch: string
  changes: number
  /** Worktrees git can't find (prunable). */
  broken: string[]
  /** The linked worktrees it has that are there, outside of it too. */
  worktrees: string[]
  error?: string
}

export async function repoStatus(repo: string): Promise<RepoStatus> {
  try {
    const { stdout } = await run('git', ['-C', repo, 'status', '--porcelain=v1', '--branch'], { timeout: 30_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
    const [head = '', ...changes] = stdout.split('\n').filter(Boolean)
    const { stdout: list } = await run('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { timeout: 30_000, windowsHide: true })
    const blocks = list.split(/\r?\n\r?\n/).filter((block) => block.trim())
    const pathOf = (block: string) => /^worktree (.+)$/m.exec(block)?.[1]?.trim() ?? '?'
    return {
      branch: head.replace(/^## /, ''),
      changes: changes.length,
      broken: blocks.filter((block) => /^prunable/m.test(block)).map(pathOf),
      // The first block is the repository itself (or, for a worktree, its main one).
      worktrees: blocks
        .slice(1)
        .filter((block) => !/^prunable/m.test(block) && !/^bare$/m.test(block))
        .map((block) => resolve(pathOf(block))),
    }
  } catch (error) {
    return { branch: '', changes: 0, broken: [], worktrees: [], error: message(error) }
  }
}

/** A repository's state in a line: branch and changes, and its worktrees that git can't find. */
export async function repoState(repo: string): Promise<string> {
  return repoStateText(await repoStatus(repo))
}

export function repoStateText(status: RepoStatus): string {
  if (status.error !== undefined) return `git schlug fehl: ${status.error}`
  const parts = [`Branch ${status.branch}`, status.changes ? `${status.changes} Änderungen` : 'sauber']
  if (status.broken.length) parts.push(`Worktrees, die git nicht findet: ${status.broken.map((p) => `\`${p}\``).join(', ')} (git worktree repair <Pfad>)`)
  return parts.join(', ')
}
