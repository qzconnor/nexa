import { parentPort, workerData } from 'node:worker_threads'
import { Hunspell } from 'hunspell-wasm'
import createHunspellModule from 'hunspell-wasm/wasm/hunspell.js'
import { SpellEngine } from './spell-engine'
import type { SpellAnswer, SpellMessage, SpellRequest } from './spell-runner'

/**
 * The spellchecker's thread: Hunspell (WebAssembly) with the dictionaries, so looking up a long
 * German text or the suggestions for a word never hold up the main process. The WebAssembly comes
 * from the main thread (`workerData.wasm`), which reads it out of the app's archive.
 */

const { wasm } = workerData as { wasm: Uint8Array }
// The package's own loader would read the file next to it, which may sit in the app's archive.
const hunspellModule = (createHunspellModule as (options: { wasmBinary: Uint8Array }) => Promise<unknown>)({ wasmBinary: wasm })
const engine = new SpellEngine(async (affixes, dictionary) => new Hunspell(await hunspellModule, affixes, dictionary))

async function answer(request: SpellRequest): Promise<unknown> {
  switch (request.op) {
    case 'load':
      return engine.load(request.dictionaries, request.words)
    case 'words':
      return engine.setWords(request.words)
    case 'check':
      return engine.check(request.words)
    case 'suggest':
      return engine.suggest(request.word, request.context)
  }
}

// One after the other: a check never meets dictionaries half loaded.
let queue: Promise<unknown> = Promise.resolve()

parentPort!.on('message', ({ id, request }: SpellMessage) => {
  const next = queue.then(() => answer(request))
  queue = next.catch(() => undefined)
  void next.then(
    (result) => parentPort!.postMessage({ id, ok: true, result } satisfies SpellAnswer),
    (error: unknown) => parentPort!.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) } satisfies SpellAnswer),
  )
})
