import { execFile, spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { DEFAULT_MOUNT_ROOT, wslUncPath, type WslDistroInfo, type WslPaths } from '@shared/wsl'

/**
 * WSL on Windows: the distributions, what Nexa needs to know of one to start a CLI in it, and the
 * command that does. A chat in a folder under `\\wsl.localhost\<distro>\` runs its CLI there through
 * `wsl.exe --exec`; Nexa only gets its JSON stream (docs/ARCHITECTURE.md, „WSL“).
 */

/** The CLIs looked for in a distribution (their names on Linux, see `CliSpec.names.posix`). */
const CLI_NAMES = ['claude', 'codex', 'agy']

/** Starting a stopped distribution and its login shell (nvm & co.) may take a while. */
const PROBE_TIMEOUT_MS = 30_000
/** A distribution's facts are asked again after this; a CLI that is missing sooner (installed meanwhile). */
const PROBE_TTL_MS = 10 * 60_000
const MISSING_TTL_MS = 15_000
const LIST_TTL_MS = 30_000

/** What Nexa knows of a distribution once it asked it. */
export interface WslDistro extends WslPaths {
  home: string
  /** The user's login shell. */
  shell: string
  /** The PATH of the user's interactive login shell, where nvm, ~/.local/bin & co. are. */
  path: string
  /** The CLIs found on it (outside Windows' drives), by name. */
  clis: Record<string, string>
  at: number
}

export interface CliLaunch {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
}

export function wslExe(): string {
  return join(process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows', 'System32', 'wsl.exe')
}

/** `wsl.exe` writes its own messages as UTF-16 unless told otherwise. */
const WSL_OWN_ENV = { WSL_UTF8: '1' }

/**
 * Asks the distribution for its facts: a shell script on stdin (no quoting through Windows' command
 * line), the login shell's PATH from `env` (works for bash, zsh and fish alike), the CLIs found on it.
 * Windows' own folders are skipped: an npm shim there (`claude` next to `claude.cmd`) would start
 * Windows' node.
 */
export const PROBE_SCRIPT = `
mount=$(wslpath -u 'C:\\' 2>/dev/null)
mount=\${mount%c/}
[ -n "$mount" ] || mount=${DEFAULT_MOUNT_ROOT}
shell=$(getent passwd "$(id -un)" | cut -d: -f7)
[ -x "$shell" ] || shell=/bin/sh
path=$("$shell" -ilc env </dev/null 2>/dev/null | sed -n 's/^PATH=//p' | tail -n 1)
[ -n "$path" ] || path=$PATH
printf 'home=%s\\n' "$HOME"
printf 'shell=%s\\n' "$shell"
printf 'mount=%s\\n' "$mount"
printf 'path=%s\\n' "$path"
for name in ${CLI_NAMES.join(' ')}; do
  found=
  IFS=:
  for dir in $path; do
    case "$dir" in "$mount"*|'') continue ;; esac
    if [ -x "$dir/$name" ] && [ ! -d "$dir/$name" ]; then found=$dir/$name; break; fi
  done
  unset IFS
  printf 'cli.%s=%s\\n' "$name" "$found"
done
`

/** The answer to `PROBE_SCRIPT`; null when it isn't one (the distribution failed to start). */
export function parseProbe(distro: string, output: string, at = Date.now()): WslDistro | null {
  const values = new Map<string, string>()
  for (const line of output.split(/\r?\n/)) {
    const eq = line.indexOf('=')
    if (eq > 0) values.set(line.slice(0, eq), line.slice(eq + 1))
  }
  const home = values.get('home')
  const path = values.get('path')
  if (!home || !path) return null
  let mountRoot = values.get('mount') || DEFAULT_MOUNT_ROOT
  if (!mountRoot.endsWith('/')) mountRoot += '/'
  const clis: Record<string, string> = {}
  for (const name of CLI_NAMES) {
    const found = values.get(`cli.${name}`)
    if (found) clis[name] = found
  }
  return { distro, home, shell: values.get('shell') || '/bin/sh', path, mountRoot, clis, at }
}

/** `wsl.exe -l -v`: the distributions with the default marked; Docker Desktop's own are left out. */
export function parseDistroList(output: string): Omit<WslDistroInfo, 'home'>[] {
  const distros: Omit<WslDistroInfo, 'home'>[] = []
  // Without WSL_UTF8 the output is UTF-16; its NULs would split every name.
  for (const line of output.replaceAll('\0', '').split(/\r?\n/).slice(1)) {
    const match = /^\s*(\*)?\s*(\S+)\s+\S+\s+(\d+)\s*$/.exec(line)
    if (!match || /^docker-desktop/i.test(match[2]!)) continue
    distros.push({ name: match[2]!, isDefault: !!match[1], version: Number(match[3]) })
  }
  return distros
}

const probes = new Map<string, Promise<WslDistro>>()
const known = new Map<string, WslDistro>()

/** The facts of a distribution, asked once and kept a while. Throws when it can't be started. */
export function wslDistro(distro: string): Promise<WslDistro> {
  const key = distro.toLowerCase()
  const cached = known.get(key)
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return Promise.resolve(cached)
  let probe = probes.get(key)
  if (!probe) {
    probe = runProbe(distro)
      .then((info) => {
        known.set(key, info)
        return info
      })
      .finally(() => probes.delete(key))
    probes.set(key, probe)
  }
  return probe
}

/** What Nexa knows of the distribution already, without asking it; null before the first time. */
export function knownWslDistro(distro: string): WslDistro | null {
  return known.get(distro.toLowerCase()) ?? null
}

/**
 * The path of a CLI in the distribution. Asks again when it was missing a while ago: it may have
 * been installed since.
 */
export async function wslCli(distro: string, names: readonly string[]): Promise<{ distro: WslDistro; exe: string | null }> {
  let info = await wslDistro(distro)
  let exe = names.map((name) => info.clis[name]).find(Boolean) ?? null
  if (!exe && Date.now() - info.at > MISSING_TTL_MS) {
    known.delete(distro.toLowerCase())
    info = await wslDistro(distro)
    exe = names.map((name) => info.clis[name]).find(Boolean) ?? null
  }
  return { distro: info, exe }
}

function runProbe(distro: string): Promise<WslDistro> {
  return new Promise((resolve, reject) => {
    const child = spawn(wslExe(), ['-d', distro, '--cd', '~', '--exec', '/bin/sh', '-s'], {
      windowsHide: true,
      env: { ...process.env, ...WSL_OWN_ENV },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`WSL (${distro}) hat nicht rechtzeitig geantwortet.`))
    }, PROBE_TIMEOUT_MS)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err = (err + chunk).slice(-2000)))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new Error(`WSL ließ sich nicht starten: ${error.message}`))
    })
    child.on('close', () => {
      clearTimeout(timer)
      const info = parseProbe(distro, out)
      if (info) resolve(info)
      else reject(new Error(`WSL (${distro}) ließ sich nicht starten${err.trim() ? `: ${err.trim().split(/\r?\n/).at(-1)}` : '.'}`))
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(PROBE_SCRIPT)
  })
}

let distroList: { at: number; list: Promise<WslDistroInfo[]> } | null = null

/** The distributions with their home folders, for the choice of a folder in one; empty without WSL. */
export function listWslDistros(): Promise<WslDistroInfo[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  if (distroList && Date.now() - distroList.at < LIST_TTL_MS) return distroList.list
  const list = new Promise<string>((resolve) => {
    execFile(wslExe(), ['-l', '-v'], { windowsHide: true, timeout: 10_000, encoding: 'utf8', env: { ...process.env, ...WSL_OWN_ENV } }, (error, stdout) =>
      resolve(error ? '' : stdout),
    )
  }).then((out) =>
    Promise.all(
      parseDistroList(out).map(async (distro) => {
        // Only the ones that run are asked: starting every distribution would take seconds each.
        const info = knownWslDistro(distro.name)
        return { ...distro, home: info ? wslUncPath(distro.name, info.home) : null }
      }),
    ),
  )
  distroList = { at: Date.now(), list }
  return list
}

/** The home folder of a distribution as Windows reaches it, asking the distribution if need be. */
export async function wslHome(distro: string): Promise<string> {
  return wslUncPath(distro, (await wslDistro(distro)).home)
}

/** Windows paths (drives, UNC): WSL translates them into the distribution's (`WSLENV` flag `/p`). */
const WINDOWS_PATH = /^(?:[a-z]:[\\/]|\\\\)/i

/** Never handed in: Windows' own, or set for the command itself. */
const NOT_FORWARDED = new Set(['PATH', 'WSLENV', 'WSL_UTF8'])

/**
 * The variables that go into the distribution: those Nexa set or changed for the CLI (its account,
 * its switches), and `always` (an account's folder and login, even when the app was started with
 * them). The rest of Windows' environment stays out: the distribution has its own.
 */
export function forwardedEnv(env: Record<string, string>, always: readonly string[] = [], base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const wanted = new Set(always.map((key) => key.toUpperCase()))
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (NOT_FORWARDED.has(key.toUpperCase()) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    if (base[key] !== value || wanted.has(key.toUpperCase())) out[key] = value
  }
  return out
}

/**
 * The command that starts `exe` (a path in the distribution) in `cwd` (a Linux path) with `args`:
 * `wsl.exe -d <distro> --cd <cwd> --exec /usr/bin/env PATH=… <exe> …`. `--exec` hands the arguments
 * over as they are, without a shell; the variables go through `WSLENV`, paths translated (`/p`), so
 * that no secret is on a command line.
 */
export function wslLaunch(distro: WslDistro, cwd: string, exe: string, args: string[], env: Record<string, string>, always: readonly string[] = []): CliLaunch {
  return {
    file: wslExe(),
    args: ['-d', distro.distro, '--cd', cwd, '--exec', '/usr/bin/env', `PATH=${distro.path}`, exe, ...args],
    // wsl.exe itself starts in a folder of Windows'; `--cd` takes the CLI to its own.
    cwd: homedir(),
    env: withWslEnv(env, forwardedEnv(env, always)),
  }
}

/** `env` for wsl.exe with `forward` named in `WSLENV`, paths to be translated (`/p`). */
function withWslEnv(env: Record<string, string>, forward: Record<string, string>): Record<string, string> {
  const flags = Object.entries(forward).map(([key, value]) => `${key}/${WINDOWS_PATH.test(value) ? 'p' : 'u'}`)
  const own = (env.WSLENV ?? '').split(':').filter(Boolean)
  return { ...env, ...forward, ...WSL_OWN_ENV, WSLENV: [...own, ...flags].join(':') }
}

/**
 * A command the user typed after `!` (user-shells.ts), in the distribution's login shell with the PATH
 * of its login, in `cwd` (a Linux path). The command goes as an argument: `--exec` hands it over whole.
 */
export function wslShellLaunch(distro: WslDistro, cwd: string, command: string): { name: string; file: string; args: string[]; env: Record<string, string> } {
  return {
    name: `${posix.basename(distro.shell)} (WSL)`,
    file: wslExe(),
    args: ['-d', distro.distro, '--cd', cwd, '--exec', '/usr/bin/env', `PATH=${distro.path}`, distro.shell, '-c', command],
    // No colours and no pager, as for the shells on Windows (UserShells sets them).
    env: { ...WSL_OWN_ENV, WSLENV: 'NO_COLOR/u:FORCE_COLOR/u:TERM/u' },
  }
}

/**
 * A terminal in the distribution (terminals.ts): its default login shell, interactive, in `cwd` (a
 * Linux path), with the variables of the chat's account that make sense there (`env`, see `forward`).
 */
export function wslTerminalLaunch(distro: string, cwd: string, env: Record<string, string>, forward: Record<string, string>): { name: string; file: string; args: string[]; env: Record<string, string> } {
  return { name: `WSL · ${distro}`, file: wslExe(), args: ['-d', distro, '--cd', cwd], env: withWslEnv(env, { ...forward, COLORTERM: 'truecolor' }) }
}

/** The facts the tests and the path translation need, for a distribution Nexa hasn't asked yet. */
export function wslPathsOf(distro: string): WslPaths {
  return { distro, mountRoot: knownWslDistro(distro)?.mountRoot ?? DEFAULT_MOUNT_ROOT }
}
