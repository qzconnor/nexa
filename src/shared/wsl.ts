/**
 * Folders in a WSL distribution, as Windows reaches them: `\\wsl.localhost\Ubuntu\home\me\app` (or the
 * older `\\wsl$\Ubuntu\…`). For Windows that is an ordinary path (Explorer, the folder dialog, Node's
 * fs); a chat in such a folder runs its CLI inside the distribution (main/wsl/).
 */

/** A folder of a distribution: its name and the path inside it (`/home/me/app`). */
export interface WslLocation {
  distro: string
  path: string
}

/** What it takes to translate paths between Windows and a distribution. */
export interface WslPaths {
  distro: string
  /** Where the distribution mounts Windows' drives, with a trailing slash (`/mnt/`, wsl.conf `automount.root`). */
  mountRoot: string
}

export const DEFAULT_MOUNT_ROOT = '/mnt/'

const UNC = /^[\\/]{2}(?:wsl\.localhost|wsl\$)[\\/]+([^\\/]+)(?:[\\/]+(.*))?$/i
const DRIVE = /^([a-z]):(?:[\\/](.*))?$/i

/** The distribution and Linux path of a WSL folder; null for every other path. */
export function wslLocation(path: string): WslLocation | null {
  const match = UNC.exec(path.trim())
  if (!match) return null
  const rest = (match[2] ?? '').split(/[\\/]+/).filter(Boolean)
  return { distro: match[1]!, path: `/${rest.join('/')}` }
}

export function isWslPath(path: string): boolean {
  return UNC.test(path.trim())
}

/** The Windows path of a folder in a distribution: `\\wsl.localhost\Ubuntu\home\me`. */
export function wslUncPath(distro: string, linuxPath: string): string {
  const rest = linuxPath.split('/').filter(Boolean)
  return `\\\\wsl.localhost\\${distro}\\${rest.join('\\')}`
}

/**
 * A Windows path as the distribution sees it: a folder of the same distribution by its Linux path, a
 * drive's under the mount root (`C:\Users` → `/mnt/c/Users`). Null for what it can't reach that way
 * (another distribution, a network share, a relative path).
 */
export function toLinuxPath(path: string, wsl: WslPaths): string | null {
  const location = wslLocation(path)
  if (location) return location.distro.toLowerCase() === wsl.distro.toLowerCase() ? location.path : null
  const drive = DRIVE.exec(path.trim())
  if (!drive) return null
  const rest = (drive[2] ?? '').split(/[\\/]+/).filter(Boolean)
  return `${wsl.mountRoot}${drive[1]!.toLowerCase()}${rest.length ? `/${rest.join('/')}` : ''}`
}

/**
 * A path the CLI in the distribution names, as Windows reaches it: under the mount root a drive's
 * (`/mnt/c/Users` → `C:\Users`), any other absolute one through `\\wsl.localhost\`. Everything else
 * (relative paths, a path Windows wrote already) stays as it is.
 */
export function toWindowsPath(path: string, wsl: WslPaths): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path
  if (path.startsWith(wsl.mountRoot)) {
    const match = /^([a-z])(?:\/(.*))?$/i.exec(path.slice(wsl.mountRoot.length))
    if (match) return `${match[1]!.toUpperCase()}:\\${(match[2] ?? '').split('/').filter(Boolean).join('\\')}`
  }
  return wslUncPath(wsl.distro, path)
}

/** How the UI names the environment of a folder: „WSL · Ubuntu“, null for this computer's own. */
export function environmentLabel(path: string | null | undefined): string | null {
  const location = path ? wslLocation(path) : null
  return location ? `WSL · ${location.distro}` : null
}

/** A distribution as Nexa offers it for new projects. */
export interface WslDistroInfo {
  name: string
  /** The one `wsl.exe` starts without `-d`. */
  isDefault: boolean
  /** WSL 1 or 2. */
  version: number
  /** The user's home folder as Windows reaches it (`\\wsl.localhost\Ubuntu\home\me`), null when it couldn't be asked. */
  home: string | null
}
