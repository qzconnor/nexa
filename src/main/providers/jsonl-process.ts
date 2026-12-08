import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { CliLaunch } from '../wsl/wsl'

export interface JsonlProcessOptions {
  onMessage(message: unknown): void
  onExit(code: number | null, stderr: string): void
  /** Lines on stdout that aren't JSON (warnings some CLIs print). */
  onText?(line: string): void
}

/**
 * How long the end of a process waits for the rest of its output: a shell or MCP server it started
 * may hold the pipe open after it died, so stdout might never close.
 */
const DRAIN_MS = 1_000

/**
 * A CLI that speaks one JSON object per line over stdin and stdout: Claude Code's stream-json and
 * Codex's app-server. Keeps the end of stderr for the error message when the process dies.
 */
export class JsonlProcess {
  private readonly child: ChildProcessWithoutNullStreams
  private stderr = ''
  /** The process ended: nothing more can be written to it. */
  private dead = false
  /** `onExit` was called: no more lines come after it. */
  private exited = false
  /** stdout was read to its end. */
  private drained = false
  private readonly ended: Promise<void>
  private endedNow!: () => void

  /** `launch`: the CLI's command, folder and environment (`CliBinary.launch`, also through WSL). */
  constructor(launch: CliLaunch, private readonly options: JsonlProcessOptions) {
    this.ended = new Promise((resolve) => (this.endedNow = resolve))
    this.child = spawn(launch.file, launch.args, {
      cwd: launch.cwd,
      env: launch.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child.stdout.setEncoding('utf8')
    this.child.stderr.setEncoding('utf8')
    const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity })
    lines.on('line', (line) => {
      if (this.exited) return
      const trimmed = line.trim()
      if (!trimmed) return
      let message: unknown
      try {
        message = JSON.parse(trimmed)
      } catch {
        options.onText?.(trimmed)
        return
      }
      try {
        options.onMessage(message)
      } catch (error) {
        console.error('[jsonl] handler failed', error)
      }
    })
    lines.on('close', () => (this.drained = true))
    this.child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-8000)
    })
    this.child.on('error', (error) => {
      this.stderr += `\n${error.message}`
      this.dead = true
      this.finish(null)
    })
    this.child.on('exit', (code) => {
      this.dead = true
      // Node may report the exit before the last lines are read (often the turn's result): they come
      // first, and nothing of the process after its end.
      if (this.drained) return this.finish(code)
      const timer = setTimeout(() => this.finish(code), DRAIN_MS)
      lines.once('close', () => {
        clearTimeout(timer)
        this.finish(code)
      })
    })
    // A write after the process died must not crash the app.
    this.child.stdin.on('error', () => undefined)
  }

  get alive(): boolean {
    return !this.dead
  }

  get pid(): number | undefined {
    return this.child.pid
  }

  write(message: unknown): void {
    if (this.dead) throw new Error('Der Prozess der CLI läuft nicht mehr.')
    this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  /** Closes stdin, so the CLI ends on its own; killed if it doesn't within `graceMs`. Resolves after `onExit`. */
  async stop(graceMs = 3000): Promise<void> {
    if (!this.dead) {
      this.child.stdin.end()
      const timer = setTimeout(() => this.kill(), graceMs)
      await this.ended
      clearTimeout(timer)
    }
    await this.ended
  }

  kill(): void {
    if (this.dead) return
    if (process.platform === 'win32' && this.child.pid) {
      // The CLI may have started children (shells, MCP servers): the whole tree goes.
      spawn('taskkill', ['/pid', String(this.child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
    } else {
      this.child.kill('SIGTERM')
    }
  }

  private finish(code: number | null): void {
    if (this.exited) return
    this.exited = true
    this.options.onExit(code, this.stderr.trim())
    this.endedNow()
  }
}
