import type { SpellSuggestion, SpellWords } from '@shared/spellcheck'
import type { Dictionary } from './spell-engine'

/** What the spellchecker's worker is asked (spell-worker.ts). */
export type SpellRequest =
  | { op: 'load'; dictionaries: Dictionary[]; words: SpellWords }
  | { op: 'words'; words: SpellWords }
  | { op: 'check'; words: string[] }
  | { op: 'suggest'; word: string; context: string }

export type SpellReply<R extends SpellRequest> = R extends { op: 'check' } ? string[] : R extends { op: 'suggest' } ? SpellSuggestion[] : void

/** A request on its way to the worker, and the answer back. */
export type SpellMessage = { id: number; request: SpellRequest }
export type SpellAnswer = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string }

/** Where the engine runs: a worker thread in the app, the test's own thread in tests. */
export interface SpellRunner {
  run<R extends SpellRequest>(request: R): Promise<SpellReply<R>>
  /** Called when the engine went away by itself, its dictionaries with it. */
  onLost: (() => void) | null
  dispose(): void
}
