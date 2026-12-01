import { execFile } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { inFolder, movedPath } from '@shared/folders'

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

/** The repositories in `root` and up to `depth` levels below, not those inside a repository. */
export async function findRepos(root: string, depth = 4): Promise<Repo[]> {
  const found: Repo[] = []
  let level = [root]
  for (let d = 0; d <= depth && level.length; d++) {
    const next: string[] = []
    for (const dir of level) {
      const git = await stat(join(dir, '.git')).catch(() => null)
      if (git?.isDirectory()) {
        found.push({ path: dir, mainGitDir: null })
        continue
      }
      if (git?.isFile()) {
        const text = await readFile(join(dir, '.git'), 'utf8').catch(() => '')
        const gitdir = /^gitdir:\s*(.+?)\s*$/m.exec(text)?.[1]
        // A worktree's points into `<main>/.git/worktrees/<name>`; a submodule's into `.git/modules`.
        const target = gitdir ? (isAbsolute(gitdir) ? gitdir : resolve(dir, gitdir)) : null
        const worktree = target && /[\\/]worktrees[\\/][^\\/]+$/.test(target) ? dirname(dirname(target)) : null
        found.push({ path: dir, mainGitDir: worktree })
        continue
      }
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.isDirectory() && !SKIP.has(entry.name)) next.push(join(dir, entry.name))
      }
    }
    level = next
  }
  return found
}

/** The worktrees a main repository knows (`.git/worktrees/*\/gitdir`), as paths of their folders. */
async function worktreesOf(repo: string): Promise<string[]> {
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
  for (const repo of repos) {
    if (repo.mainGitDir === null) {
      const worktrees = await worktreesOf(repo.path)
      if (!worktrees.length) continue
      const paths = worktrees.map((path) => movedPath(path, from, to) ?? path)
      try {
        await run('git', ['-C', repo.path, 'worktree', 'repair', ...paths], { timeout: 30_000, windowsHide: true })
        lines.push(`git worktree repair in \`${repo.path}\`: ${paths.length === 1 ? '1 Worktree' : `${paths.length} Worktrees`} (${paths.map((p) => `\`${p}\``).join(', ')})`)
      } catch (error) {
        lines.push(`git worktree repair in \`${repo.path}\` schlug fehl: ${message(error)}`)
      }
      continue
    }
    // Its main repository moved along: that one's repair above mends it.
    if (inFolder(repo.mainGitDir, to) || inFolder(repo.mainGitDir, from)) continue
    try {
      await run('git', ['-C', repo.path, 'worktree', 'repair'], { timeout: 30_000, windowsHide: true })
      lines.push(`git worktree repair im Worktree \`${repo.path}\` (Hauptrepo in \`${dirname(repo.mainGitDir)}\`)`)
    } catch (error) {
      lines.push(`git worktree repair im Worktree \`${repo.path}\` schlug fehl: ${message(error)}`)
    }
  }
  return lines
}

/** A repository's state in a line: branch and changes, and its worktrees that git can't find. */
export async function repoState(repo: string): Promise<string> {
  try {
    const { stdout } = await run('git', ['-C', repo, 'status', '--porcelain=v1', '--branch'], { timeout: 30_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
    const [head = '', ...changes] = stdout.split('\n').filter(Boolean)
    const branch = head.replace(/^## /, '')
    const parts = [`Branch ${branch}`, changes.length ? `${changes.length} Änderungen` : 'sauber']
    const { stdout: list } = await run('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { timeout: 30_000, windowsHide: true })
    const broken = list
      .split(/\r?\n\r?\n/)
      .filter((block) => /^prunable/m.test(block))
      .map((block) => /^worktree (.+)$/m.exec(block)?.[1] ?? '?')
    if (broken.length) parts.push(`Worktrees, die git nicht findet: ${broken.map((p) => `\`${p}\``).join(', ')} (git worktree repair <Pfad>)`)
    return parts.join(', ')
  } catch (error) {
    return `git schlug fehl: ${message(error)}`
  }
}
