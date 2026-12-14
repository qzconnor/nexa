import { readFile } from 'node:fs/promises'
import type { Worker } from 'node:worker_threads'
import deAff from '@dictionaries/dictionary-de/index.aff?asset'
import deDic from '@dictionaries/dictionary-de/index.dic?asset'
import enAff from '@dictionaries/dictionary-en/index.aff?asset'
import enDic from '@dictionaries/dictionary-en/index.dic?asset'
import enGbAff from '@dictionaries/dictionary-en-gb/index.aff?asset'
import enGbDic from '@dictionaries/dictionary-en-gb/index.dic?asset'
import hunspellWasm from 'hunspell-wasm/wasm/hunspell.wasm?asset'
import type { Dictionary } from './spell-engine'
import type { SpellAnswer, SpellReply, SpellRequest, SpellRunner } from './spell-runner'
import createSpellWorker from './spell-worker?nodeWorker'

/** The files of the bundled dictionaries (`SPELLCHECK_DICTIONARIES`), copied next to the app's code at build time. */
const FILES: Record<string, { aff: string; dic: string }> = {
  'de-DE': { aff: deAff, dic: deDic },
  'en-US': { aff: enAff, dic: enDic },
  'en-GB': { aff: enGbAff, dic: enGbDic },
}

/** A dictionary's files as text; read here, in the main thread, which can read the app's archive. */
export async function readDictionary(language: string): Promise<Dictionary | null> {
  const files = FILES[language]
  if (!files) return null
  const [aff, dic] = await Promise.all([readFile(files.aff, 'utf8'), readFile(files.dic, 'utf8')])
  return { language, aff, dic }
}

/**
 * The spellchecker in a worker thread, started with the first request. Should it end (a crash), the
 * open requests fail and the next one starts a new worker; whoever asks loads the dictionaries again.
 */
export class WorkerRunner implements SpellRunner {
  private worker: Worker | null = null
  private starting: Promise<Worker> | null = null
  private nextId = 1
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  /** Called when the worker ended by itself: its dictionaries are gone. */
  onLost: (() => void) | null = null

  private start(): Promise<Worker> {
    if (this.worker) return Promise.resolve(this.worker)
    this.starting ??= this.spawn().finally(() => (this.starting = null))
    return this.starting
  }

  private async spawn(): Promise<Worker> {
    const wasm = new Uint8Array(await readFile(hunspellWasm))
    const worker = createSpellWorker({ workerData: { wasm }, transferList: [wasm.buffer as ArrayBuffer] })
    worker.on('message', ({ id, ...answer }: SpellAnswer) => {
      const waiting = this.pending.get(id)
      if (!waiting) return
      this.pending.delete(id)
      if (answer.ok) waiting.resolve(answer.result)
      else waiting.reject(new Error(answer.error))
    })
    const lost = (reason: string) => {
      if (this.worker !== worker) return
      this.worker = null
      for (const waiting of this.pending.values()) waiting.reject(new Error(reason))
      this.pending.clear()
      this.onLost?.()
    }
    worker.on('error', (error) => {
      console.warn('[spellcheck] worker failed', error)
      lost(error.message)
    })
    worker.on('exit', (code) => lost(`Die Rechtschreibprüfung wurde beendet (${code}).`))
    // A spellchecker waiting for words doesn't keep the app from quitting.
    worker.unref()
    this.worker = worker
    return worker
  }

  async run<R extends SpellRequest>(request: R): Promise<SpellReply<R>> {
    const worker = await this.start()
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
      worker.postMessage({ id, request })
    })
  }

  dispose(): void {
    const worker = this.worker
    this.worker = null
    this.onLost = null
    void worker?.terminate()
  }
}
