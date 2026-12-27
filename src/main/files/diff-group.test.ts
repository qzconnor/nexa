import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { splitPatches } from './diff-group'
import { FileTreeService } from './file-tree-service'

const section = (path: string, line = 'x') => `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+${line}\n`
const split = (out: string, paths: string[]) => {
  const patches = splitPatches(Buffer.from(out), paths)
  return patches && Object.fromEntries([...patches].map(([path, bytes]) => [path, bytes.toString()]))
}

describe('splitPatches', () => {
  it('gives each file its section, and none to a file without changes', () => {
    const a = section('a b.ts', 'diff --git a/c.ts b/c.ts')
    const b = section('b.ts', '* Unmerged path c.ts\r')
    expect(split(a + b, ['b.ts', 'a b.ts', 'c.ts'])).toEqual({ 'a b.ts': a, 'b.ts': b, 'c.ts': '' })
    expect(split('', ['a'])).toEqual({ a: '' })
  })

  it('knows names git quotes', () => {
    const head = 'diff --git "a/gr\\303\\274n.ts" "b/gr\\303\\274n.ts"\nold mode 100644\nnew mode 100755\n'
    expect(split(head, ['grün.ts'])).toEqual({ 'grün.ts': head })
    const plain = 'diff --git a/grün.ts b/grün.ts\nold mode 100644\nnew mode 100755\n'
    expect(split(plain, ['grün.ts'])).toEqual({ 'grün.ts': plain })
    const odd = 'diff --git "a/x\\"\\t\\001.ts" "b/x\\"\\t\\001.ts"\nold mode 100644\nnew mode 100755\n'
    expect(split(odd, ['x"\t\x01.ts'])).toEqual({ 'x"\t\x01.ts': odd })
  })

  it('leaves out a file that is more than one section, in conflict, or was a folder', () => {
    expect(split(section('a') + section('a') + section('b'), ['a', 'b'])).toEqual({ b: section('b') })
    expect(split(`* Unmerged path a\n${section('a')}${section('b')}`, ['a', 'b'])).toEqual({ b: section('b') })
    expect(split(`${section('b')}* Unmerged path a\n`, ['a', 'b'])).toEqual({ b: section('b') })
    expect(split(section('a') + section('a/x'), ['a', 'a/x'])).toEqual({ 'a/x': section('a/x') })
  })

  it('gives nothing when it meets something else', () => {
    expect(split(section('a') + section('other'), ['a'])).toBeNull()
    expect(split('diff --git a b\nold mode 1\n', ['a', 'b'])).toBeNull()
    expect(split(`${section('a')}Submodule lib 123..456:\n`, ['a', 'lib'])).toBeNull()
    expect(split('warning\n', ['a'])).toBeNull()
  })
})

describe('FileTreeService.diffs', () => {
  let dir: string
  let repo: string
  let service: FileTreeService

  beforeEach(async () => {
    service = new FileTreeService()
    dir = await mkdtemp(join(tmpdir(), 'diff-group-'))
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(dir, 'no-gitconfig'))
    vi.stubEnv('GIT_CEILING_DIRECTORIES', tmpdir())
    vi.stubEnv('GIT_DIR', undefined)
    vi.stubEnv('GIT_WORK_TREE', undefined)
    repo = join(dir, 'repo')
    mkdirSync(repo)
    git('init', '-q')
    git('config', 'core.autocrlf', 'false')
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    service.dispose()
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', ...args], {
      cwd: repo,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  const write = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), content)
  }
  const commit = (message: string) => {
    git('add', '-A')
    git('commit', '-qm', message)
    return git('rev-parse', 'HEAD').trim()
  }
  /** Compares the group with one call per file; gives the paths the group left to those. */
  const compare = async (paths: string[], base: string | null = null, root = repo): Promise<string[]> => {
    const group = await service.diffs(root, paths, base)
    expect(group).toHaveLength(paths.length)
    for (const [i, path] of paths.entries()) {
      if (group[i]) expect(group[i], path).toEqual(await service.diff(root, path, false, base))
    }
    return paths.filter((_, i) => !group[i])
  }

  const text = (word: string, eol = '\n') => Array.from({ length: 30 }, (_, i) => (i === 15 ? word : `line ${i}`)).join(eol) + eol
  const names = ['plain.ts', 'with space.ts', 'grün/ä ö.ts', 'sub/deep/x.ts', "it's.ts", 'crlf.txt', 'latin1.txt', 'gone.ts', 'staged.ts', 'run.sh', 'mode-and-text.sh', 'noeol.txt', 'tricky.txt', 'same.ts', 'empty.txt', 'attr.txt']
  const all = [...names, 'moved-to.ts', 'moved-edited.ts', 'data.bin', 'utf16.txt', 'pic.png', 'lib', 'new.ts', 'neu ü.ts', 'new-staged.ts', 'new.bin', 'big.txt', 'was-dir', 'was-file/x.ts', 'nowhere.ts']

  function setUp(): { first: string } {
    const lib = join(dir, 'lib-origin')
    mkdirSync(lib)
    const inLib = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'ignore' })
    inLib(lib, 'init', '-q')
    writeFileSync(join(lib, 'x.txt'), 'x')
    inLib(lib, 'add', '-A')
    inLib(lib, 'commit', '-qm', 'lib')

    for (const name of names) write(name, text('old'))
    write('.gitattributes', 'attr.txt -diff\n')
    write('crlf.txt', text('old', '\r\n'))
    write('latin1.txt', Buffer.from(text('größe'), 'latin1'))
    write('empty.txt', '')
    write('moved-from.ts', text('moved'))
    write('moved-edited-from.ts', text('moved edited'))
    write('data.bin', Buffer.from([1, 0, 2, 0, 3]))
    write('utf16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text('alt'), 'utf16le')]))
    write('pic.png', Buffer.from([0x89, 0x50, 0, 1]))
    write('was-dir/a.ts', text('a'))
    write('was-file', text('file'))
    write('second.ts', text('zwei'))
    git('submodule', 'add', '-q', lib, 'lib')
    const first = commit('init')
    // Committed since: only a review of the branch shows these.
    write('second.ts', text('two'))
    write('later.ts', text('later'))
    git('mv', 'moved-edited-from.ts', 'moved-edited.ts')
    commit('second')

    for (const name of names) if (name !== 'same.ts') write(name, text('new'))
    write('crlf.txt', text('new', '\r\n'))
    write('latin1.txt', Buffer.from(text('größer ä'), 'latin1'))
    write('noeol.txt', text('new').trimEnd())
    write('tricky.txt', `${text('old')}diff --git a/plain.ts b/plain.ts\n* Unmerged path plain.ts\nnew file mode 1\n\rdiff --git a/x b/x\n`)
    write('run.sh', text('old'))
    write('moved-edited.ts', text('moved and edited'))
    write('data.bin', Buffer.from([1, 0, 9]))
    write('utf16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text('neu'), 'utf16le')]))
    write('pic.png', Buffer.from([0x89, 0x50, 0, 2]))
    write('new-staged.ts', text('added'))
    git('add', 'staged.ts', 'new-staged.ts')
    git('mv', 'moved-from.ts', 'moved-to.ts')
    if (process.platform === 'win32') git('update-index', '--chmod=+x', 'run.sh', 'mode-and-text.sh')
    else for (const name of ['run.sh', 'mode-and-text.sh']) chmodSync(join(repo, name), 0o755)
    rmSync(join(repo, 'gone.ts'))
    write('new.ts', text('untracked'))
    write('neu ü.ts', text('unbekannt', '\r\n'))
    write('new.bin', Buffer.from([0, 1, 2]))
    write('big.txt', 'x'.repeat(5 * 1024 * 1024))
    rmSync(join(repo, 'was-dir'), { recursive: true })
    rmSync(join(repo, 'was-file'))
    write('was-file/x.ts', text('inside'))
    writeFileSync(join(repo, 'lib', 'y.txt'), 'y')
    inLib(join(repo, 'lib'), 'add', '-A')
    inLib(join(repo, 'lib'), 'commit', '-qm', 'more')
    return { first }
  }

  it('answers as one call per file does', async () => {
    const { first } = setUp()
    const paths = all.filter((path) => path !== 'was-dir')
    expect((await compare(paths)).sort()).toEqual(['attr.txt', 'data.bin', 'moved-to.ts', 'pic.png', 'utf16.txt'])
    const sinceFirst = await compare([...paths, 'second.ts', 'later.ts'], first)
    expect(sinceFirst.sort()).toEqual(['attr.txt', 'data.bin', 'moved-edited.ts', 'moved-to.ts', 'pic.png', 'utf16.txt'])
    // A folder of the repository as the root.
    expect(await compare(['deep/x.ts', 'nothing.ts'], null, join(repo, 'sub'))).toEqual([])
    // A file where a folder was: git answers with what was in it as well.
    write('was-dir', text('now a file'))
    await compare(all)
    for (const path of all) await compare([path, 'plain.ts'])
  }, 60_000)

  it('answers the same whatever the git configuration says', async () => {
    setUp()
    const paths = all.filter((path) => path !== 'was-dir')
    for (const [key, value] of [
      ['core.quotePath', 'false'],
      ['diff.noprefix', 'true'],
      ['diff.mnemonicPrefix', 'true'],
      ['diff.submodule', 'log'],
      ['diff.relative', 'true'],
      ['diff.suppressBlankEmpty', 'true'],
      ['core.autocrlf', 'true'],
    ] as const) {
      git('config', key, value)
      await compare(paths)
      await compare(['x.ts', 'deep/x.ts'], null, join(repo, 'sub'))
      if (key !== 'core.autocrlf') git('config', '--unset', key)
    }
  }, 60_000)

  it('tells files of the same name apart with diff.relative', async () => {
    write('sub/x.ts', text('a'))
    write('sub/sub/x.ts', text('b'))
    commit('init')
    write('sub/sub/x.ts', text('changed'))
    git('config', 'diff.relative', 'true')
    await compare(['x.ts', 'sub/x.ts'], null, join(repo, 'sub'))
  })

  it('leaves files in conflict to their own call', async () => {
    write('a.ts', text('a'))
    write('b.ts', text('b'))
    commit('init')
    git('checkout', '-qb', 'other')
    write('a.ts', text('other'))
    commit('other')
    git('checkout', '-q', 'main')
    write('a.ts', text('main'))
    commit('main')
    expect(() => git('merge', 'other')).toThrow()
    write('b.ts', text('changed'))
    const left = await compare(['a.ts', 'b.ts'])
    expect(left).not.toContain('b.ts')
  })

  it('leaves all to their own call before the first commit, outside a repository, and what is over the limits', async () => {
    write('a.ts', text('a'))
    expect(await compare(['a.ts', 'b.ts'])).toEqual(['a.ts', 'b.ts'])
    commit('init')
    // More than one answer or one command line holds.
    const long = Array.from({ length: 4 }, (_, i) => `long-${i}.txt`)
    for (const path of long) write(path, 'y'.repeat(400_000))
    expect(await compare(long)).toEqual(long.slice(2))
    const deep = Array.from({ length: 100 }, (_, i) => `${'n'.repeat(200)}-${i}.ts`)
    expect((await service.diffs(repo, deep)).filter((diff) => !diff).length).toBeGreaterThan(10)
    const plain = join(dir, 'plain')
    mkdirSync(plain)
    writeFileSync(join(plain, 'a.ts'), 'a')
    expect(await service.diffs(plain, ['a.ts'])).toEqual([null])
    await expect(service.diffs(repo, ['a.ts'], '--output=x')).rejects.toThrow('Ungültiger Commit')
    renameSync(join(repo, 'a.ts'), join(repo, 'c.ts'))
    expect(await compare(['a.ts', '../a.ts', 'c.ts'])).toEqual(['../a.ts'])
  }, 30_000)
})
