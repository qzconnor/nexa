import { readdir, stat } from 'node:fs/promises'
import { join, parse, resolve } from 'node:path'
import { pathSegments } from '@shared/folders'

/**
 * How a path is written, where Windows doesn't care but the CLIs do: Claude Code names its project
 * folder after the working directory exactly as written (`c--…` for `c:\…`), and a path stays in the
 * configs as it was written there.
 */

const WINDOWS_PATH = /^(?:[a-z]:|\\\\|\/\/)/i

/**
 * The path as the disk spells it: the drive letter upper case, each folder that exists as it is
 * named there (`…\vogelperspektive` for a typed `…\Vogelperspektive`); what doesn't exist stays as given.
 * Elsewhere than on Windows the path as it is: case tells folders apart there.
 */
export async function trueCase(path: string, platform: NodeJS.Platform = process.platform): Promise<string> {
  if (platform !== 'win32') return path
  const full = resolve(path)
  const { root } = parse(full)
  const rest = pathSegments(full.slice(root.length))
  let current = root.replace(/^[a-z](?=:)/, (drive) => drive.toUpperCase())
  for (let i = 0; i < rest.length; i++) {
    const want = rest[i]!
    const names = await readdir(current).catch(() => null)
    // A folder with case-sensitive names (WSL) may have both: the one written counts.
    const found = names?.includes(want) ? want : names?.find((name) => name.toLowerCase() === want.toLowerCase())
    if (found) {
      current = join(current, found)
      continue
    }
    // A short 8.3 name (`RUNNER~1`) isn't listed, yet leads on: kept as written, the folders below it still checked.
    if (!(await stat(join(current, want)).then(() => true, () => false))) return join(current, ...rest.slice(i))
    current = join(current, want)
  }
  return current
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * `text` with the folder `from` and the paths in it at `to`: in a command line, a config's string or
 * an argument (`--directory=C:\alt\mcp`), written with slashes, backslashes or doubled backslashes (JSON,
 * TOML) as the text has it, without regard to case where Windows has none. `C:\alt\app-neu` is
 * another folder than `C:\alt\app` and stays.
 */
export function replaceFolder(text: string, from: string, to: string): string {
  const parts = pathSegments(from)
  if (!parts.length || !text) return text
  const windows = WINDOWS_PATH.test(from)
  const separator = '(?:\\\\\\\\|\\\\|/)'
  const lead = from.startsWith('\\\\') || from.startsWith('//') ? `${separator}{2}` : from.startsWith('/') ? '/' : ''
  // Not inside a longer name, neither before nor after (`/mnt/home/x` doesn't hold `/home/x`).
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_.~\\\\/-])${lead}${parts.map(escape).join(separator)}(?![\\p{L}\\p{N}_.-])`, windows ? 'giu' : 'gu')
  const toParts = pathSegments(to)
  const toLead = to.startsWith('\\\\') || to.startsWith('//') ? 2 : to.startsWith('/') ? 1 : 0
  return text.replace(pattern, (match) => {
    const style = match.includes('\\\\') ? '\\\\' : match.includes('\\') ? '\\' : match.includes('/') ? '/' : WINDOWS_PATH.test(to) ? '\\' : '/'
    return `${style.repeat(toLead)}${toParts.join(style)}`
  })
}
