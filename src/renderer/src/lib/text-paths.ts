/**
 * Finds the file paths in what a step of the agent did (its command, its arguments, its output) or in
 * a message, for the menu that opens and copies them. No parser of any one shell: commands come from
 * bash, PowerShell and cmd, answers are markdown. Paths in quotes may hold spaces; the variables a
 * command sets itself are filled in (`D="C:/x"; ls "$D/log.txt"`), as the paths that matter often
 * come that way, and relative ones are resolved where the command went (`cd`) or in the chat's folder.
 * What only looks like a path (a URL, a package, a glob, a branch) stays out; whether a path is there
 * is the caller's to check.
 */

export interface FoundPath {
  /** As it was written, its variables filled in and a line number (`:12`) cut off. */
  text: string
  /**
   * Absolute, to open and check it: a relative one resolved in the folder, Git Bash's `/c/…` as `C:/…`.
   * Null where it can't be: a relative one without a folder, a Unix path on Windows outside WSL.
   */
  absolute: string | null
  /** A relative one resolved in the other folders it may be meant in (`bases`), for when `absolute` isn't there. */
  alternatives?: string[]
  /**
   * Written out in full where the step was given it (not a relative name resolved by a guess, not in
   * what it printed): a path even where it isn't there (any more), like a temp file deleted since.
   */
  certain?: true
}

export interface PathSource {
  text: string
  /**
   * What the step printed: only absolute paths count (names of a listing are relative to anything), and
   * none of them is `certain`.
   */
  absoluteOnly?: boolean
}

export interface PathContext {
  /** The folder relative paths are resolved in: the chat's. */
  cwd?: string | null
  /**
   * Other folders a relative path may be meant in, after `cwd`: the agent often works in a folder of
   * the chat's (a repository in the project), and an answer doesn't say which.
   */
  bases?: readonly string[]
  /** The user's home folder, for `~/…`. */
  home?: string | null
  /** The paths are Windows paths: Unix ones are made Windows ones where that is known. */
  windows?: boolean
}

/** More would be a list rather than a menu; the first ones are the ones the step is about. */
export const MAX_PATHS = 40
/** A long output is mostly more of the same. */
const MAX_SOURCE_CHARS = 50_000

/** Bash `NAME=value` (also after `export`), PowerShell `$name = 'value'` and `$env:NAME = 'value'`. */
const BASH_ASSIGNMENT = /(?:^|[\s;&|(])(?:export\s+|local\s+|declare\s+)?([A-Za-z_]\w*)=(?:"((?:[^"\\\r\n]|\\.)*)"|'([^'\r\n]*)'|([^\s;&|"'`]*))/g
const PS_ASSIGNMENT = /\$(?:env:)?([A-Za-z_]\w*)\s*=\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)')/gi
const VARIABLE = /\$\{([A-Za-z_]\w*)\}|\$(?:env:)?([A-Za-z_]\w*)/gi
/** `cd`, `cd /d` (cmd), `pushd`, `Set-Location`, `sl`: where the command goes before it works. */
const CHANGE_DIR = /(?:^|[\s;&|(])(?:cd(?:\s+\/d)?|pushd|set-location|sl)\s+(?:-path\s+)?("[^"\r\n]+"|'[^'\r\n]+'|[^\s;&|)]+)/gi
const QUOTED = /"([^"\r\n]+)"|'([^'\r\n]+)'|`([^`\r\n]+)`/g
/** Where an unquoted path ends: blanks, quotes and what shells and markdown put around words. */
const DELIMITERS = /[\s"'`;|&<>(){}[\],=]+/
/** Stands in for a quoted path while the rest is cut into words, so that the order stays. */
const SLOT = /^\u0001(\d+)\u0001$/

const WINDOWS_ABSOLUTE = /^[a-z]:[\\/]./i
const UNC = /^\\\\[^\\/]+[\\/][^\\/]+/
const HOME = /^~[\\/]./
/** At least two segments: `/tmp` alone, a slash command or an option (`/c`) is too often no path. */
const UNIX_ABSOLUTE = /^\/[^/]+\/[^/]/
const DOT_RELATIVE = /^\.\.?[\\/]./
/** A file name's extension, which makes `src/main/index.ts` a path and `origin/main` none. */
const EXTENSION = /[^\\/.]\.[a-z0-9_-]{1,10}$/i
/** `github.com/…`, `1.2/…`: a host or a version, not a folder. */
const HOST_LIKE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i
/** Signs of a pattern or of something unresolved: a glob, a variable not set here, a redirection. */
const NOT_A_PATH = /[$%*?<>|"\r\n\u0001]/
const UNIX_DEVICE = /^\/(dev|proc|sys)\//

/** The paths in these texts, in the order they come, each once. */
export function findPaths(sources: readonly (string | PathSource)[], context: PathContext = {}, max = MAX_PATHS): FoundPath[] {
  const variables = new Map<string, string>()
  const found = new Map<string, FoundPath>()
  for (const source of sources) {
    const { text, absoluteOnly = false } = typeof source === 'string' ? { text: source } : source
    if (!text) continue
    const expanded = expandVariables(text.slice(0, MAX_SOURCE_CHARS), variables)
    const changed = changedDir(expanded, context)
    // Where the command went first; the chat's folder stays a place to look.
    const here = changed ? { ...context, cwd: changed, bases: [...(context.cwd ? [context.cwd] : []), ...(context.bases ?? [])] } : context
    for (const candidate of candidates(expanded)) {
      const path = classify(candidate, here)
      if (!path) continue
      const absolute = looksAbsolute(path.text)
      if (absoluteOnly && !absolute) continue
      const key = pathKey(path.absolute ?? path.text, context.windows)
      if (!found.has(key)) found.set(key, absolute && path.absolute && !absoluteOnly ? { ...path, certain: true } : path)
      if (found.size >= max) return [...found.values()]
    }
  }
  return [...found.values()]
}

/**
 * Takes up the variables the text sets, then fills in those it uses. A value is filled in when it is
 * set, so `B="$A/x"` builds on `A`. One not set here stays, and a path with it is none.
 */
export function expandVariables(text: string, variables: Map<string, string>): string {
  const lookup = (name: string) => variables.get(name) ?? variables.get(name.toLowerCase())
  const fill = (value: string) => value.replace(VARIABLE, (whole, braced?: string, bare?: string) => lookup(braced ?? bare ?? '') ?? whole)
  for (const pattern of [BASH_ASSIGNMENT, PS_ASSIGNMENT]) {
    for (const match of text.matchAll(pattern)) {
      const name = match[1]!
      const value = fill(match[2] ?? match[3] ?? match[4] ?? '')
      variables.set(name, value)
      // PowerShell's names know no case.
      if (pattern === PS_ASSIGNMENT) variables.set(name.toLowerCase(), value)
    }
  }
  return fill(text)
}

/** The folder the command changes to first, absolute: its relative paths are meant from there. */
function changedDir(text: string, context: PathContext): string | null {
  for (const match of text.matchAll(CHANGE_DIR)) {
    const target = match[1]!.replace(/^["']|["']$/g, '')
    if (target.startsWith('-') || NOT_A_PATH.test(target)) continue
    const path = classify(target, context)
    if (path?.absolute) return path.absolute
    // `cd src`, `cd ..`: a folder has no extension to tell it by, the `cd` tells.
    if (!path && context.cwd && !looksAbsolute(target)) return joinPath(context.cwd, target)
  }
  return null
}

/** What could be a path, in the order it comes: quoted strings that are one whole (spaces and all), the other words. */
export function candidates(text: string): string[] {
  const quoted: string[] = []
  const words = takeQuoted(text, quoted, 0).split(DELIMITERS).filter(Boolean)
  return words.map((word) => {
    const slot = SLOT.exec(word)
    return slot ? quoted[Number(slot[1])]! : word
  })
}

/** A quoted string that is a path is taken whole; the inside of one that isn't is searched (`-Command "cat 'C:\a b'"`). */
function takeQuoted(text: string, out: string[], depth: number): string {
  return text.replace(QUOTED, (whole: string, double?: string, single?: string, back?: string) => {
    const inner = double ?? single ?? back ?? ''
    const trimmed = inner.trim()
    if (trimmed && !NOT_A_PATH.test(trimmed) && looksAbsolute(trimmed)) {
      out.push(trimmed)
      return ` \u0001${out.length - 1}\u0001 `
    }
    return depth < 2 ? ` ${takeQuoted(inner, out, depth + 1)} ` : whole
  })
}

function looksAbsolute(text: string): boolean {
  const path = stripFileUrl(text)
  return WINDOWS_ABSOLUTE.test(path) || UNC.test(path) || HOME.test(path) || UNIX_ABSOLUTE.test(path)
}

/** `file:///C:/x` and `file:///home/x` as paths. */
function stripFileUrl(text: string): string {
  const match = /^file:\/\/(?:localhost)?(\/.*)$/i.exec(text)
  if (!match) return text
  let path = match[1]!
  if (/^\/[a-z]:[\\/]/i.test(path)) path = path.slice(1)
  try {
    return decodeURI(path)
  } catch {
    return path
  }
}

/** A word as a path, cleaned of what stands around it in prose and markdown; null when it is none. */
export function classify(word: string, context: PathContext = {}): FoundPath | null {
  let text = word
    .trim()
    // Markdown's emphasis and a sentence's brackets and punctuation around it; `_` is too often part of
    // a name, and one `~` in front is the home folder.
    .replace(/^(?:[*([{<]|~~)+/, '')
    .replace(/(?:[*.,;:!?)\]}>]|~~)+$/, '')
  text = stripFileUrl(text)
    // A line (and column) behind it: `src/a.ts:12:4`, `a.ts#L12-L20`.
    .replace(/(?::\d+){1,2}$/, '')
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .replace(/[.,;:]+$/, '')
  if (text.length < 4 || NOT_A_PATH.test(text)) return null

  if (WINDOWS_ABSOLUTE.test(text) || UNC.test(text)) return { text, absolute: text }
  if (HOME.test(text)) return { text, absolute: context.home ? joinPath(context.home, text.slice(2)) : null }
  if (UNIX_ABSOLUTE.test(text)) {
    if (UNIX_DEVICE.test(text)) return null
    return { text, absolute: context.windows ? unixOnWindows(text, context.cwd) : text }
  }
  if (DOT_RELATIVE.test(text) || isRelativeFile(text)) {
    const alternatives = (context.bases ?? []).map((base) => joinPath(base, text))
    return { text, absolute: context.cwd ? joinPath(context.cwd, text) : null, ...(alternatives.length ? { alternatives } : {}) }
  }
  return null
}

/** Whether a path the text names is relative, so that other folders could be where it is (`bases`). */
export function isRelative(path: FoundPath): boolean {
  return !looksAbsolute(path.text)
}

/** `src/main/index.ts`, `src\a.ts`: folders and a file with an extension, starting like a name. */
function isRelativeFile(text: string): boolean {
  if (!/[\\/]/.test(text) || !/^[\w.]/.test(text) || text.includes(':') || !EXTENSION.test(text)) return false
  return !HOST_LIKE.test(text.split(/[\\/]/)[0]!)
}

/**
 * A Unix path where the files are Windows ones: Git Bash's `/c/Users` and WSL's `/mnt/c/Users` on
 * that drive; in a chat that works in WSL (`\\wsl.localhost\Ubuntu\…`) within that distribution.
 * Others (Git Bash's own `/tmp`) can't be told.
 */
function unixOnWindows(path: string, cwd: string | null | undefined): string | null {
  const drive = /^\/(?:mnt\/)?([a-z])(\/.*)?$/i.exec(path)
  if (drive) return `${drive[1]!.toUpperCase()}:${drive[2] ?? '/'}`
  const wsl = cwd ? /^(\\\\wsl(?:\.localhost|\$)\\[^\\]+)/i.exec(cwd) : null
  return wsl ? `${wsl[1]}${path.replace(/\//g, '\\')}` : null
}

/** `rel` within `base`, with `.` and `..` resolved, in the separator `base` uses. */
export function joinPath(base: string, rel: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  const unc = /^[\\/]{2}[^\\/]/.test(base)
  const out: string[] = []
  for (const part of `${base}/${rel}`.split(/[\\/]+/)) {
    if (part === '.') continue
    // The root (a drive, '' before a Unix path's first slash) stays.
    if (part === '..') {
      if (out.length > 1) out.pop()
    } else out.push(part)
  }
  if (out.length > 1 && out.at(-1) === '') out.pop()
  return (unc ? sep : '') + out.join(sep)
}

/**
 * The folders above a path, the nearest first, down to its root (a drive, `/`, a share): where to look
 * for what is left of one that is gone.
 */
export function parentsOf(path: string, max = 10): string[] {
  const sep = path.includes('\\') ? '\\' : '/'
  const unc = /^[\\/]{2}[^\\/]/.test(path)
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]+/)
  // A share's root is `\\server\share`: '', server, share.
  const keep = unc ? 3 : 1
  const out: string[] = []
  for (let n = parts.length - 1; n >= keep && out.length < max; n--) {
    const head = parts.slice(0, n)
    if (unc) out.push(sep + head.join(sep))
    else out.push(n === 1 ? head[0] + sep : head.join(sep))
  }
  return out
}

/** One key for the ways to write one path: either slash, a slash at the end, case on Windows. */
export function pathKey(path: string, windows?: boolean): string {
  const key = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return windows ? key.toLowerCase() : key
}
