import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findRepos, repairWorktreesAfterMove, repoState } from './git-repos'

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
})
