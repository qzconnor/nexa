import { execFile, type ExecFileOptions } from 'node:child_process'

/**
 * Programs that run once and answer with their output (git, a CLI's `--version` or `/usage`, `reg`
 * and the like). Windows creates a process while the thread that asks for it waits: about 10 ms for git,
 * 0.3 s for `agy.exe`, more on a slow PC or with an eager virus scanner, and in the main process
 * every window's input waits along. So the app has a thread of its own for it (`exec-thread.ts`,
 * `setExecRunner`); without one (tests) they run from here.
 */

export interface ExecOptions extends Pick<ExecFileOptions, 'cwd' | 'env' | 'timeout' | 'maxBuffer' | 'windowsHide'> {
  /** `buffer`: the output as bytes. */
  encoding?: 'utf8' | 'buffer'
  /** Goes to the program's standard input. */
  input?: string | Uint8Array
}

/** What `execFile` says went wrong, as far as it crosses threads. */
export interface ExecFailure {
  message: string
  /** The exit code, or why it couldn't run (`ENOENT` …). */
  code?: string | number
  killed?: boolean
  syscall?: string
}

export interface ExecResult {
  error: ExecFailure | null
  stdout: string | Uint8Array
  stderr: string | Uint8Array
}

export type ExecRunner = (file: string, args: readonly string[], options: ExecOptions) => Promise<ExecResult>

/** Runs a program from this thread. */
export const execHere: ExecRunner = (file, args, { input, ...options }) =>
  new Promise((resolve) => {
    const failed = (e: Error): ExecFailure => {
      const { code, killed, syscall } = e as Error & ExecFailure
      return { message: e.message, ...(code !== undefined && code !== null ? { code } : {}), ...(killed ? { killed } : {}), ...(syscall ? { syscall } : {}) }
    }
    try {
      const child = execFile(file, [...args], { ...options, encoding: options.encoding ?? 'utf8' } as ExecFileOptions, (error, stdout, stderr) =>
        resolve({ error: error ? failed(error) : null, stdout, stderr }),
      )
      if (input === undefined) return
      // A program that doesn't read its input mustn't fail the call by closing the pipe early.
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(input)
    } catch (error) {
      const empty = options.encoding === 'buffer' ? new Uint8Array() : ''
      resolve({ error: failed(error as Error), stdout: empty, stderr: empty })
    }
  })

let runner: ExecRunner = execHere

export function setExecRunner(next: ExecRunner): void {
  runner = next
}

/** `execFile` off the main thread; never throws, `error` says what went wrong. */
export function exec(file: string, args: readonly string[], options: ExecOptions & { encoding: 'buffer' }): Promise<{ error: ExecFailure | null; stdout: Buffer; stderr: Buffer }>
export function exec(file: string, args: readonly string[], options?: ExecOptions & { encoding?: 'utf8' }): Promise<{ error: ExecFailure | null; stdout: string; stderr: string }>
export async function exec(file: string, args: readonly string[], options: ExecOptions = {}): Promise<ExecResult> {
  const result = await runner(file, args, options)
  if (options.encoding !== 'buffer') return result
  // Bytes from another thread come as a plain array of them.
  const bytes = (data: string | Uint8Array): Buffer => (typeof data === 'string' ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength))
  return { error: result.error, stdout: bytes(result.stdout), stderr: bytes(result.stderr) }
}
