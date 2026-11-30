import { randomUUID } from 'node:crypto'
import type { CommandOption, ModelOption } from '@shared/types'
import { isPlainObject } from '@shared/utils'
import type { AccountEnv } from '../../accounts/account-env'
import { cliEnv, type CliBinary, type CliLaunch } from '../cli-binary'
import { JsonlProcess } from '../jsonl-process'

type Json = Record<string, unknown>

const PROBE_TIMEOUT_MS = 20_000

export interface ProbeOptions {
  cwd: string
  /** More arguments, e.g. `--model`. */
  args?: string[]
  /** Control requests asked after `initialize`, one after the other. */
  requests?: Json[]
  /** How long to wait after `initialize` before the other requests (MCP servers connect meanwhile). */
  delayMs?: number
  /** More environment variables, under the account's own. */
  env?: Record<string, string>
  /**
   * How long the process stays after the answers: Claude Code connects the MCP servers after
   * `initialize` and reports the commands again with their prompts (`system/commands_changed`).
   */
  watchMs?: number
  onCommands?: (raw: unknown) => void
}

/**
 * A short Claude Code process that gets no prompt, so it costs no tokens: it answers `initialize` and
 * the control requests asked after it, then ends. The answers in order (`initialize` first); null when
 * it failed or took too long.
 */
export async function probeClaude(binary: CliBinary, account: AccountEnv, options: ProbeOptions): Promise<Json[] | null> {
  let launch: CliLaunch
  try {
    launch = await binary.launch(
      ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', ...(options.args ?? [])],
      options.cwd,
      cliEnv({ ...options.env, ...account.set }, account.unset),
    )
  } catch {
    return null
  }
  return new Promise((resolve) => {
    const requests: Json[] = [{ subtype: 'initialize' }, ...(options.requests ?? [])]
    const answers: Json[] = []
    let proc: JsonlProcess | null = null
    let id = ''
    let settled = false
    let watchTimer: ReturnType<typeof setTimeout> | undefined
    const end = () => {
      clearTimeout(watchTimer)
      if (proc?.alive) void proc.stop(1000)
    }
    const settle = (result: Json[] | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
      if (result && options.watchMs) watchTimer = setTimeout(end, options.watchMs)
      else end()
    }
    const ask = () => {
      id = randomUUID()
      proc?.write({ type: 'control_request', request_id: id, request: requests[answers.length] })
    }
    const timer = setTimeout(() => settle(null), PROBE_TIMEOUT_MS)
    try {
      proc = new JsonlProcess(
        launch,
        {
          onMessage: (m) => {
            if (!isPlainObject(m)) return
            if (m.type === 'system' && m.subtype === 'commands_changed') {
              options.onCommands?.(m.commands)
              return
            }
            if (settled || m.type !== 'control_response' || !isPlainObject(m.response) || m.response.request_id !== id) return
            answers.push(isPlainObject(m.response.response) ? m.response.response : {})
            if (answers.length === requests.length) settle(answers)
            else if (answers.length === 1 && options.delayMs) setTimeout(ask, options.delayMs)
            else ask()
          },
          onExit: () => {
            clearTimeout(watchTimer)
            settle(null)
          },
        },
      )
      ask()
    } catch {
      settle(null)
    }
  })
}

/** A Claude Code process without a prompt that answers control requests until it is stopped. */
export interface ClaudeControl {
  request(request: Json, timeoutMs?: number): Promise<Json>
  stop(): void
  readonly alive: boolean
}

/**
 * Starts a Claude Code process like `probeClaude`, but keeps it for more than one round: for what
 * takes a while, like an MCP server's sign-in, whose answer from the browser the process receives.
 * Resolves once it answered `initialize`.
 */
export async function openClaudeControl(binary: CliBinary, account: AccountEnv, cwd: string, env: Record<string, string> = {}): Promise<ClaudeControl> {
  const pending = new Map<string, { resolve: (value: Json) => void; reject: (error: Error) => void }>()
  const launch = await binary.launch(
    ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'],
    cwd,
    cliEnv({ ...env, ...account.set }, account.unset),
  )
  const proc = new JsonlProcess(launch, {
    onMessage: (m) => {
      if (!isPlainObject(m) || m.type !== 'control_response' || !isPlainObject(m.response)) return
      const id = typeof m.response.request_id === 'string' ? m.response.request_id : ''
      const waiter = pending.get(id)
      if (!waiter) return
      pending.delete(id)
      if (m.response.subtype === 'error') waiter.reject(new Error(typeof m.response.error === 'string' ? m.response.error : 'Claude Code hat die Anfrage abgelehnt.'))
      else waiter.resolve(isPlainObject(m.response.response) ? m.response.response : {})
    },
    onExit: () => {
      for (const waiter of pending.values()) waiter.reject(new Error('Claude Code wurde beendet.'))
      pending.clear()
    },
  })
  const control: ClaudeControl = {
    request: (request, timeoutMs = PROBE_TIMEOUT_MS) =>
      new Promise((resolve, reject) => {
        const id = randomUUID()
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error('Claude Code hat nicht rechtzeitig geantwortet.'))
        }, timeoutMs)
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer)
            resolve(value)
          },
          reject: (error) => {
            clearTimeout(timer)
            reject(error)
          },
        })
        try {
          proc.write({ type: 'control_request', request_id: id, request })
        } catch (error) {
          pending.delete(id)
          clearTimeout(timer)
          reject(error as Error)
        }
      }),
    stop: () => {
      if (proc.alive) void proc.stop(1000)
    },
    get alive() {
      return proc.alive
    },
  }
  return control.request({ subtype: 'initialize' }).then(
    () => control,
    (error: Error) => {
      control.stop()
      throw error
    },
  )
}

/**
 * Commands of Claude Code that only make sense in its terminal, or that Nexa does itself (model,
 * effort, title, a new chat; renderer `lib/chat-commands.ts` lists Nexa's in their place): left out
 * of the composer's list.
 */
const LEFT_OUT = new Set(['clear', 'color', 'focus', 'heapdump', 'model', 'effort', 'rename', 'extra-usage', 'agents', 'workflow-launch-exec'])

/** Claude Code's commands (`initialize`, `commands_changed`) as the composer offers them. */
export function claudeCommands(raw: unknown): CommandOption[] | null {
  if (!Array.isArray(raw)) return null
  const commands: CommandOption[] = []
  for (const c of raw) {
    if (!isPlainObject(c) || typeof c.name !== 'string' || !c.name || c.name.startsWith('__') || LEFT_OUT.has(c.name)) continue
    // An MCP server's prompt is called by its name with `(MCP)`, as the CLI lists it.
    const mcp = c.name.endsWith(' (MCP)')
    commands.push({
      name: mcp ? c.name.slice(0, -' (MCP)'.length) : c.name,
      description: typeof c.description === 'string' && c.description ? c.description : undefined,
      argumentHint: typeof c.argumentHint === 'string' && c.argumentHint ? c.argumentHint : undefined,
      aliases: Array.isArray(c.aliases) ? c.aliases.filter((a): a is string => typeof a === 'string') : undefined,
      kind: mcp ? 'mcp' : 'command',
      insert: `/${c.name}`,
    })
  }
  return commands
}

/**
 * Claude Code's models (`initialize`). Its own default („Default (recommended)“) is named after the
 * model it stands for, as `resolvedModel` says: „Standard (Opus 5.5)“, without that name again at the
 * start of its description („Opus 5.5 · Best for …“).
 */
export function claudeModels(raw: unknown): ModelOption[] | null {
  if (!Array.isArray(raw)) return null
  const entries = raw.filter(isPlainObject).filter((m) => typeof m.value === 'string')
  const nameOf = (resolved: unknown): string | undefined => {
    const named = entries.find((m) => m.value !== 'default' && resolved && m.resolvedModel === resolved && typeof m.displayName === 'string')
    return named?.displayName as string | undefined
  }
  return entries.map((m) => {
    const description = typeof m.description === 'string' && m.description ? m.description : undefined
    const efforts = Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.filter((e): e is string => typeof e === 'string') : undefined
    if (m.value !== 'default') {
      return { id: m.value as string, label: typeof m.displayName === 'string' ? m.displayName : (m.value as string), description, efforts }
    }
    // Without a model of its own in the list, the description's start names it.
    const actual = nameOf(m.resolvedModel) ?? (description?.includes(' · ') ? description.split(' · ')[0] : undefined)
    return {
      id: '',
      label: actual ? `Standard (${actual})` : 'Standard',
      description: actual && description?.startsWith(`${actual} · `) ? description.slice(actual.length + 3) : description,
      efforts,
      isDefault: true,
    }
  })
}
