import { appendFile, copyFile, mkdir, readdir, readFile, rename, rm, rmdir, stat, truncate, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { pathSegments } from '@shared/folders'

/**
 * Brings the contents of one of Claude Code's project folders into another that is there already
 * (a project moved onto the folder of another, a chat's memory taken along): file by file, never over
 * a file there. A file both have with the same content goes from the source; one with another content
 * stays in the source and is reported. A memory file is the exception: it comes along under a name of
 * its own (`konflikt-aus-alt.md`), so no memory is left without an index line. The memory's index
 * (`MEMORY.md`) gets the source's lines it lacks, pointing at the renamed files, so both indexes'
 * memories are found.
 */

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'])

/** Renames, trying again a few times: a virus scanner or the search index holds a file for a moment on Windows. */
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

/** What a merge did, to undo it, and what it left. */
export interface MergeLog {
  moved: [from: string, to: string][]
  copied: string[]
  /** Files that went from the source: the same file lay in the target (`same`), or their content is kept. */
  dropped: { file: string; same?: string; content?: Buffer }[]
  /** Lines added to a target's file, with its size before. */
  appended: [file: string, size: number][]
  removedDirs: string[]
  madeDirs: string[]
  /** Files left in the source, relative to where the merge began: the target has them with another content. */
  conflicts: string[]
  /** Memory files the target has with another content, taken along under another name: relative to where the merge began, and the new name. */
  renamed: [file: string, name: string][]
}

export const emptyMergeLog = (): MergeLog => ({ moved: [], copied: [], dropped: [], appended: [], removedDirs: [], madeDirs: [], conflicts: [], renamed: [] })

export interface MergeOptions {
  /** Leaves the source as it is. */
  copy?: boolean
  /** Where the merge began, for the names in the log. */
  root?: string
  /** What a memory file both have differently is named after in the target (`<name>-aus-<label>.md`), e.g. the old folder. */
  label?: string
}

const INDEX = 'MEMORY.md'

/** What a memory file from `oldCwd` is named after when the target has one of that name already: its last two folders. */
export function memoryLabel(oldCwd: string): string {
  return pathSegments(oldCwd).slice(-2).join('-')
}

/** Whether `dir` is a memory folder of Claude Code, whose files the index names. */
const isMemoryDir = (dir: string) => basename(dir).toLowerCase() === 'memory'

/** A name for a memory file the target has with another content: free there, telling where it came from. */
async function freeName(target: string, name: string, label: string): Promise<string> {
  const stem = name.replace(/\.md$/i, '')
  const tag = label.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'alt'
  for (let n = 1; n < 100; n++) {
    const candidate = `${stem}-aus-${tag}${n === 1 ? '' : `-${n}`}.md`
    if (!(await stat(join(target, candidate)).catch(() => null))) return candidate
  }
  throw new Error(`Kein freier Name für „${name}“ in ${target}`)
}

/** The index's lines with the links to renamed files pointing at their new names. */
function relink(text: string, renames: ReadonlyMap<string, string>): string {
  let next = text
  for (const [from, to] of renames) {
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    next = next.replace(new RegExp(`(\\]\\((?:\\./)?)${escaped}(?=\\))`, 'g'), `$1${to}`)
  }
  return next
}

async function sameContent(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([stat(a), stat(b)])
  if (x.size !== y.size) return false
  const [p, q] = await Promise.all([readFile(a), readFile(b)])
  return p.equals(q)
}

/** The lines of an index that aren't blank or its heading. */
function indexLines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#'))
}

/** Adds the lines of `source` (an index's text) that `into` lacks; the size of `into` before, null when it had them all. */
async function mergeIndex(source: string, into: string): Promise<number | null> {
  const target = await readFile(into, 'utf8')
  const known = new Set(indexLines(target).map((line) => line.trim()))
  const missing = indexLines(source).filter((line) => !known.has(line.trim()))
  if (!missing.length) return null
  const size = Buffer.byteLength(target)
  // On a line of its own, also when the file ends in the middle of one.
  const ending = size > 0 && !target.endsWith('\n') ? '\n' : ''
  await appendFile(into, `${ending}${missing.join('\n')}\n`, 'utf8')
  return size
}

/** Moves or copies one file into a place that is free. */
async function bring(from: string, into: string, log: MergeLog, copy: boolean | undefined): Promise<void> {
  if (copy) {
    await copyFile(from, into)
    log.copied.push(into)
  } else {
    await renameRetrying(from, into)
    log.moved.push([from, into])
  }
}

/**
 * Brings what `source` holds into `target` (made if missing), as described above; `copy` leaves the
 * source as it is. `root`: where the merge began, for the conflicts' names.
 */
export async function mergeFolder(source: string, target: string, log: MergeLog, options: MergeOptions = {}): Promise<void> {
  const root = options.root ?? source
  if (!(await stat(target).catch(() => null))) {
    await mkdir(target, { recursive: true })
    log.madeDirs.push(target)
  }
  const memory = isMemoryDir(source)
  /** Memory files of this folder taken along under another name, for the index's links. */
  const renames = new Map<string, string>()
  // The index last: it links to the files as they are named once they are through.
  const entries = (await readdir(source, { withFileTypes: true })).sort((a, b) => Number(a.name === INDEX) - Number(b.name === INDEX))
  for (const entry of entries) {
    const from = join(source, entry.name)
    const into = join(target, entry.name)
    const there = await stat(into).catch(() => null)
    if (entry.isDirectory()) {
      if (!there || there.isDirectory()) await mergeFolder(from, into, log, { ...options, root })
      else log.conflicts.push(relative(root, from))
      continue
    }
    if (!entry.isFile()) continue
    if (memory && entry.name === INDEX) {
      await mergeMemoryIndex(from, into, there?.isFile() ? 'file' : there ? 'other' : null, renames, log, options, root)
      continue
    }
    if (!there) {
      await bring(from, into, log, options.copy)
      continue
    }
    if (!there.isFile()) {
      log.conflicts.push(relative(root, from))
      continue
    }
    if (await sameContent(from, into)) {
      if (!options.copy) {
        await rm(from)
        log.dropped.push({ file: from, same: into })
      }
      continue
    }
    if (memory && /\.md$/i.test(entry.name)) {
      const name = await freeName(target, entry.name, options.label ?? '')
      await bring(from, join(target, name), log, options.copy)
      renames.set(entry.name, name)
      log.renamed.push([relative(root, from), name])
      continue
    }
    log.conflicts.push(relative(root, from))
  }
  if (!options.copy && (await rmdir(source).then(() => true, () => false))) log.removedDirs.push(source)
}

/**
 * A memory folder's index into the target's: the lines it lacks added, with links to files that came
 * under another name pointing there; without an index there, the source's as it is (relinked).
 */
async function mergeMemoryIndex(
  from: string,
  into: string,
  there: 'file' | 'other' | null,
  renames: ReadonlyMap<string, string>,
  log: MergeLog,
  options: MergeOptions,
  root: string,
): Promise<void> {
  if (there === 'other') {
    log.conflicts.push(relative(root, from))
    return
  }
  const content = await readFile(from)
  const text = relink(content.toString('utf8'), renames)
  if (there === null) {
    if (!renames.size) return bring(from, into, log, options.copy)
    await writeFile(into, text, 'utf8')
    log.copied.push(into)
  } else {
    const size = await mergeIndex(text, into)
    if (size !== null) log.appended.push([into, size])
  }
  if (!options.copy) {
    await rm(from)
    log.dropped.push({ file: from, content })
  }
}

/** Puts back what `mergeFolder` did, last first. */
export async function undoMerge(log: MergeLog): Promise<void> {
  for (const [file, size] of [...log.appended].reverse()) await truncate(file, size)
  for (const dir of [...log.removedDirs].reverse()) await mkdir(dir, { recursive: true })
  for (const { file, same, content } of [...log.dropped].reverse()) {
    await mkdir(dirname(file), { recursive: true })
    if (content) await writeFile(file, content)
    else if (same) await copyFile(same, file)
  }
  for (const [from, to] of [...log.moved].reverse()) {
    await mkdir(dirname(from), { recursive: true })
    await renameRetrying(to, from)
  }
  for (const file of [...log.copied].reverse()) await rm(file, { force: true })
  for (const dir of [...log.madeDirs].reverse()) await rmdir(dir).catch(() => undefined)
}
