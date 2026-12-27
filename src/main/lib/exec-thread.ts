import type { Worker } from 'node:worker_threads'
import type { ExecResult, ExecRunner } from './exec'
import { execHere } from './exec'
import type { ExecAnswer, ExecRequest } from './exec-worker'
import createExecWorker from './exec-worker?nodeWorker'

/** The thread goes after this long without a command: it holds about 13 MB, and a new one starts in no time. */
const IDLE_MS = 2 * 60_000

let worker: Worker | null = null
let idle: ReturnType<typeof setTimeout> | null = null
let nextId = 1
const pending = new Map<number, (result: ExecResult) => void>()

function start(): Worker {
  const started = createExecWorker({})
  started.on('message', ({ id, ...result }: ExecAnswer) => {
    const done = pending.get(id)
    pending.delete(id)
    done?.(result)
    if (pending.size || worker !== started) return
    idle = setTimeout(() => {
      worker = null
      void started.terminate()
    }, IDLE_MS)
    idle.unref()
  })
  const lost = (reason: string) => {
    if (worker !== started) return
    worker = null
    // Not run again from here: a command may have done its work already.
    const waiting = [...pending.values()]
    pending.clear()
    for (const done of waiting) done({ error: { message: reason }, stdout: '', stderr: '' })
  }
  started.on('error', (error) => {
    console.warn('[exec] thread failed', error)
    lost(error.message)
  })
  started.on('exit', (code) => lost(`exec thread ended (${code})`))
  // A thread waiting for commands doesn't keep the app from quitting.
  started.unref()
  return started
}

/** Runs programs from a thread of its own (see exec.ts), started with the first one. */
export const execInThread: ExecRunner = (file, args, options) => {
  if (idle) clearTimeout(idle)
  idle = null
  try {
    worker ??= start()
  } catch (error) {
    console.warn('[exec] thread could not start', error)
    return execHere(file, args, options)
  }
  const thread = worker
  return new Promise((resolve) => {
    const id = nextId++
    pending.set(id, resolve)
    // The thread has the environment of its start; the app's may have changed since (shell-env.ts).
    thread.postMessage({ id, file, args, options: { ...options, env: { ...(options.env ?? process.env) } } } satisfies ExecRequest)
  })
}
