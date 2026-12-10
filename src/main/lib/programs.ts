import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { folderKey, inFolder } from '@shared/folders'

const run = promisify(execFile)

/**
 * The programs running on this computer, for `programs_close`: by name, id, or whether they run from
 * or in a folder (their executable or command line names it), which is what keeps a folder from
 * moving more often than not. Nexa itself stays out of it; what it started only when asked for
 * (`nexaChildren`), without the CLIs of its chats, which `chats_pause` ends.
 */

export interface ProgramInfo {
  pid: number
  /** As the system names its image (`Code.exe`, `node`). */
  name: string
  parentPid: number | null
  path: string | null
  commandLine: string | null
}

/** Processes no one should close from here: the system's own ones. */
const SYSTEM = new Set(['system', 'idle', 'registry', 'smss.exe', 'csrss.exe', 'wininit.exe', 'winlogon.exe', 'services.exe', 'lsass.exe', 'svchost.exe', 'dwm.exe', 'fontdrvhost.exe', 'memory compression', 'launchd', 'kernel_task', 'systemd', 'init'])

export async function listPrograms(): Promise<ProgramInfo[]> {
  if (process.platform === 'win32') {
    const script =
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress'
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 30_000 })
    const parsed: unknown = JSON.parse(stdout || '[]')
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return list.flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return []
      const p = raw as Record<string, unknown>
      if (typeof p.ProcessId !== 'number' || typeof p.Name !== 'string') return []
      return [
        {
          pid: p.ProcessId,
          name: p.Name,
          parentPid: typeof p.ParentProcessId === 'number' ? p.ParentProcessId : null,
          path: typeof p.ExecutablePath === 'string' ? p.ExecutablePath : null,
          commandLine: typeof p.CommandLine === 'string' ? p.CommandLine : null,
        },
      ]
    })
  }
  const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,comm=,args='], { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 })
  return stdout.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(line)
    if (!match) return []
    return [{ pid: Number(match[1]), parentPid: Number(match[2]), name: basename(match[3]!), path: match[3]!.startsWith('/') ? match[3]! : null, commandLine: match[4] || null }]
  })
}

/** Nexa and everything it started (its CLIs, their shells): `chats_pause` ends those, not this. */
export function ownProcesses(programs: readonly ProgramInfo[], self = process.pid): Set<number> {
  const own = new Set([self])
  let grew = true
  while (grew) {
    grew = false
    for (const p of programs) {
      if (p.parentPid !== null && own.has(p.parentPid) && !own.has(p.pid)) {
        own.add(p.pid)
        grew = true
      }
    }
  }
  return own
}

export interface ProgramFilter {
  names?: readonly string[]
  pids?: readonly number[]
  /** Programs whose executable lies in this folder or whose command line names it. */
  folder?: string
  /** Programs that hold the folder otherwise (their working directory, an open file): picked too. */
  holders?: readonly number[]
  /**
   * What Nexa started that may be picked too (its terminals and what runs in them, MCP servers of the
   * CLIs): all but these. Without it, nothing Nexa started is picked.
   */
  nexaChildren?: { except: ReadonlySet<number> }
}

const imageKey = (name: string) => name.toLowerCase().replace(/\.exe$/, '')

/** The programs the filter picks, without the system's and Nexa's own (Nexa itself never). */
export function pickPrograms(programs: readonly ProgramInfo[], filter: ProgramFilter, self = process.pid, nexaImage = process.execPath): ProgramInfo[] {
  const own = ownProcesses(programs, self)
  const names = new Set((filter.names ?? []).map(imageKey))
  const pids = new Set([...(filter.pids ?? []), ...(filter.holders ?? [])])
  const folder = filter.folder ? folderKey(filter.folder) : null
  return programs.filter((p) => {
    if (SYSTEM.has(p.name.toLowerCase())) return false
    if (own.has(p.pid)) {
      // Nexa's own processes (its windows, GPU, helpers) run from its executable.
      const nexa = p.pid === self || (!!p.path && folderKey(p.path) === folderKey(nexaImage))
      if (nexa || !filter.nexaChildren || filter.nexaChildren.except.has(p.pid)) return false
    }
    if (pids.has(p.pid) || names.has(imageKey(p.name))) return true
    if (!folder) return false
    if (p.path && inFolder(p.path, filter.folder!)) return true
    if (!p.commandLine) return false
    const line = process.platform === 'win32' ? p.commandLine.toLowerCase().replaceAll('/', '\\') : p.commandLine
    return line.includes(process.platform === 'win32' ? folder.toLowerCase() : folder)
  })
}

/** Whether a process still runs (one of another user counts: it can't be asked, yet it is there). */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The programs in an order where one comes after those it runs under: closing a parent often ends its children. */
export function parentsFirst<T extends { pid: number }>(picked: readonly T[], programs: readonly ProgramInfo[]): T[] {
  const parent = new Map(programs.map((p) => [p.pid, p.parentPid]))
  const depth = (pid: number) => {
    let n = 0
    for (let at = parent.get(pid); at != null && n < 64; at = parent.get(at)) n++
    return n
  }
  return [...picked].sort((a, b) => depth(a.pid) - depth(b.pid))
}

/** Asks a program to end (as closing its window does); `force`: ends it hard, with what it started. */
export async function closeProgram(pid: number, force: boolean): Promise<void> {
  if (process.platform === 'win32') {
    await run('taskkill.exe', ['/PID', String(pid), ...(force ? ['/T', '/F'] : [])], { windowsHide: true, timeout: 15_000 })
    return
  }
  process.kill(pid, force ? 'SIGKILL' : 'SIGTERM')
}
