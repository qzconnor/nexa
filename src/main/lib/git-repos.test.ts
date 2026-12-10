import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findRepos, repairWorktreesAfterMove, repoOf, repoState } from './git-repos'

let root: string
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true })

/** A repository with one commit. */
function repo(path: string): void {
  mkdirSync(path, { recursive: true })
  git(path, 'init', '-q')
  git(path, 'commit', '-q', '--allow-empty', '-m', 'start')
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexa-git-repos-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('repairWorktreesAfterMove', () => {
  it('mends worktrees outside of a main repository that moved, and a worktree that moved away from its main', { timeout: 30_000 }, async () => {
    const from = join(root, 'alt')
    const to = join(root, 'neu')
    repo(join(from, 'praxisraum'))
    git(join(from, 'praxisraum'), 'worktree', 'add', '-q', join(root, 'pwt', 'v0'))
    repo(join(root, 'haupt'))
    git(join(root, 'haupt'), 'worktree', 'add', '-q', join(from, 'wt'))
    expect((await findRepos(from)).map((r) => [r.path, r.mainGitDir !== null])).toEqual(
      expect.arrayContaining([
        [join(from, 'praxisraum'), false],
        [join(from, 'wt'), true],
      ]),
    )

    renameSync(from, to)
    const lines = await repairWorktreesAfterMove(to, from)

    expect(lines).toHaveLength(2)
    expect(git(join(root, 'pwt', 'v0'), 'status', '--porcelain=v1', '--branch')).toMatch(/^## /)
    expect(await repoState(join(root, 'haupt'))).not.toContain('nicht findet')
    expect(await repoState(join(to, 'praxisraum'))).toMatch(/^Branch .+, sauber$/)
  })

  it.runIf(process.platform === 'win32')('writes the new spelling into the worktrees’ files when only the case changed', { timeout: 30_000 }, async () => {
    // Named by its short 8.3 name, as the temp folder of a CI runner is (`C:\Users\RUNNER~1\…`): git
    // writes the long one into its files.
    const short = execFileSync('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${root}').ShortPath`], {
      encoding: 'utf8',
      windowsHide: true,
    }).trim()
    const from = join(short || root, 'Quelle')
    const to = join(short || root, 'quelle')
    repo(join(from, 'haupt'))
    git(join(from, 'haupt'), 'worktree', 'add', '-q', join(from, 'wt'))
    renameSync(from, to)

    const lines = await repairWorktreesAfterMove(to, from)

    expect(lines).toEqual(['Git: Pfade der Worktrees in neuer Schreibweise (2 Dateien)'])
    expect(readFileSync(join(to, 'wt', '.git'), 'utf8')).toContain('/quelle/haupt/')
    expect(readdirSync(join(to, 'haupt', '.git', 'worktrees')).map((name) => readFileSync(join(to, 'haupt', '.git', 'worktrees', name, 'gitdir'), 'utf8'))).toEqual([
      expect.stringContaining('/quelle/wt/'),
    ])
  })
})

describe('findRepos', () => {
  it('finds repositories in a repository when asked, and the one a folder lies in', { timeout: 30_000 }, async () => {
    repo(join(root, 'WebSites'))
    repo(join(root, 'WebSites', 'gora-osaznanie'))
    mkdirSync(join(root, 'WebSites', 'gora-osaznanie', 'src'))
    expect((await findRepos(root, 2)).map((r) => r.path)).toEqual([join(root, 'WebSites')])
    expect((await findRepos(root, 2, true)).map((r) => r.path)).toEqual([join(root, 'WebSites'), join(root, 'WebSites', 'gora-osaznanie')])
    expect((await repoOf(join(root, 'WebSites', 'gora-osaznanie', 'src')))?.path).toBe(join(root, 'WebSites', 'gora-osaznanie'))
  })
})
