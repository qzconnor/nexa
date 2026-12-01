import { appendFile, copyFile, mkdir, readdir, readFile, rename, rm, rmdir, stat, truncate, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'

/**
 * Brings the contents of one of Claude Code's project folders into another that is there already
 * (a project moved onto the folder of another, a chat's memory taken along): file by file, never over
 * a file there. A file both have with the same content goes from the source; one with another content
 * stays in the source and is reported. The memory's index (`MEMORY.md`) gets the source's lines it
 * lacks, so both indexes' memories are found.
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
}

export const emptyMergeLog = (): MergeLog => ({ moved: [], copied: [], dropped: [], appended: [], removedDirs: [], madeDirs: [], conflicts: [] })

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

/** Adds the lines of `from` that `into` lacks; the size of `into` before, null when it had them all. */
async function mergeIndex(from: string, into: string): Promise<number | null> {
  const [source, target] = await Promise.all([readFile(from, 'utf8'), readFile(into, 'utf8')])
  const known = new Set(indexLines(target).map((line) => line.trim()))
  const missing = indexLines(source).filter((line) => !known.has(line.trim()))
  if (!missing.length) return null
  const size = Buffer.byteLength(target)
  // On a line of its own, also when the file ends in the middle of one.
  const ending = size > 0 && !target.endsWith('\n') ? '\n' : ''
  await appendFile(into, `${ending}${missing.join('\n')}\n`, 'utf8')
  return size
}

/**
 * Brings what `source` holds into `target` (made if missing), as described above; `copy` leaves the
 * source as it is. `root`: where the merge began, for the conflicts' names.
 */
export async function mergeFolder(source: string, target: string, log: MergeLog, options: { copy?: boolean; root?: string } = {}): Promise<void> {
  const root = options.root ?? source
  if (!(await stat(target).catch(() => null))) {
    await mkdir(target, { recursive: true })
    log.madeDirs.push(target)
  }
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    const into = join(target, entry.name)
    const there = await stat(into).catch(() => null)
    if (entry.isDirectory()) {
      if (!there || there.isDirectory()) await mergeFolder(from, into, log, { ...options, root })
      else log.conflicts.push(relative(root, from))
      continue
    }
    if (!entry.isFile()) continue
    if (!there) {
      if (options.copy) {
        await copyFile(from, into)
        log.copied.push(into)
      } else {
        await renameRetrying(from, into)
        log.moved.push([from, into])
      }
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
    if (entry.name === 'MEMORY.md') {
      const content = await readFile(from)
      const size = await mergeIndex(from, into)
      if (size !== null) log.appended.push([into, size])
      if (!options.copy) {
        await rm(from)
        log.dropped.push({ file: from, content })
      }
      continue
    }
    log.conflicts.push(relative(root, from))
  }
  if (!options.copy && (await rmdir(source).then(() => true, () => false))) log.removedDirs.push(source)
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
