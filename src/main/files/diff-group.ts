/*
 * One `git diff` for many files, taken apart into each file's patch. Only what is beyond doubt is
 * handed out: every other file is asked on its own, so a review shows the same either way.
 */

const NEWLINE = 0x0a
const SECTION = 'diff --git '
const UNMERGED = '* Unmerged path '
/** How the lines of a patch start (contents always behind a sign), apart from the two above. */
const LINE = /^(?:[-+ @\\\n]|index |new (?:file )?mode |old mode |deleted file mode |Binary files )/

/** `name` as git writes it when it has to quote it (`quote.c`); `bytes`: letters beyond ASCII too (`core.quotePath`, on by default). */
function quoted(name: string, bytes: boolean): string {
  let out = ''
  let needed = false
  for (const byte of Buffer.from(name)) {
    const char = String.fromCharCode(byte)
    const escape = '\x07\b\t\n\v\f\r"\\'.indexOf(char)
    if (escape !== -1) out += `\\${'abtnvfr"\\'[escape]}`
    else if (byte < 0x20 || byte === 0x7f || (bytes && byte > 0x7f)) out += `\\${byte.toString(8).padStart(3, '0')}`
    else {
      out += char
      continue
    }
    needed = true
  }
  return needed ? `"${out}"` : out
}

/**
 * The patches in `out`, what `git diff --no-renames` wrote for `paths` (from the top of the repository),
 * by path; '' for one without changes. A path is missing when its patch is more than one plain section
 * (a file that became a link, a conflict, a folder where a file was). Null when `out` holds anything
 * not understood, as with other prefixes or another submodule format in the user's git configuration.
 */
export function splitPatches(out: Buffer, paths: readonly string[]): Map<string, Buffer> | null {
  // latin1: one character per byte, as the lines are compared.
  const heads = new Map<string, string>()
  for (const path of paths) {
    for (const bytes of [true, false]) {
      heads.set(`${SECTION}${quoted(`a/${path}`, bytes)} ${quoted(`b/${path}`, bytes)}`, path)
    }
  }
  const byName = new Map(paths.map((path) => [Buffer.from(path).toString('latin1'), path]))
  const patches = new Map<string, Buffer>(paths.map((path) => [path, out.subarray(0, 0)]))
  const seen = new Set<string>()
  const unsure = new Set<string>()
  let current: string | null = null
  let from = 0
  const close = (end: number) => {
    if (current !== null) patches.set(current, out.subarray(from, end))
    current = null
  }
  for (let at = 0; at < out.length; ) {
    const newline = out.indexOf(NEWLINE, at)
    const end = newline === -1 ? out.length : newline
    const start = out.toString('latin1', at, Math.min(end + 1, at + 20))
    if (start.startsWith(SECTION)) {
      close(at)
      const path = heads.get(out.toString('latin1', at, end))
      if (path === undefined) return null
      if (seen.has(path)) unsure.add(path)
      seen.add(path)
      // Asked for a file where a folder is now (or was), git answers with what is in the folder too.
      for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) unsure.add(path.slice(0, slash))
      current = path
      from = at
    } else if (start.startsWith(UNMERGED)) {
      close(at)
      const path = byName.get(out.toString('latin1', at + UNMERGED.length, end))
      if (path === undefined) return null
      unsure.add(path)
    } else if (current === null || !LINE.test(start)) return null
    at = end + 1
  }
  close(out.length)
  for (const path of unsure) patches.delete(path)
  return patches
}
