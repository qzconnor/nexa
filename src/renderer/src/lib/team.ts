import type { SessionRuntime } from '@shared/chat'
import type { SessionMeta } from '@shared/types'

/** What the team panel lists a helper under. */
export type HelperState = 'waiting' | 'trouble' | 'running' | 'done'

/** The groups of the panel, in this order: what the user has to do comes first. */
export const HELPER_GROUPS: readonly { id: HelperState; title: string }[] = [
  { id: 'waiting', title: 'Wartet auf dich' },
  { id: 'trouble', title: 'Fehler und Limit' },
  { id: 'running', title: 'Arbeitet' },
  { id: 'done', title: 'Fertig' },
]

export function helperState(meta: SessionMeta, runtime: SessionRuntime): HelperState {
  if (runtime.status === 'waiting') return 'waiting'
  if (runtime.status === 'running' || runtime.status === 'starting' || runtime.background?.agents) return 'running'
  const ended = meta.helper?.report?.kind ?? meta.helper?.last
  if (runtime.status === 'error' || runtime.resume || ended === 'error' || ended === 'limit') return 'trouble'
  return 'done'
}

/** Said beside its name where the group's title alone would mislead. */
export function helperNote(meta: SessionMeta, runtime: SessionRuntime): string | null {
  const state = helperState(meta, runtime)
  const ended = meta.helper?.report?.kind ?? meta.helper?.last
  if (state === 'trouble') return runtime.resume || ended === 'limit' ? 'Am Limit' : 'Fehlgeschlagen'
  return state === 'done' && ended === 'stopped' ? 'Angehalten' : null
}

/** The helpers of a chat, the first started on top; archived ones are put away. */
export function helpersOf(sessions: readonly SessionMeta[], coordinator: string): SessionMeta[] {
  return sessions.filter((m) => m.helper?.of === coordinator && !m.archived).sort((a, b) => a.createdAt - b.createdAt)
}

/** Nexa gathers reports for a few seconds; what waits longer beside an idle coordinator waits for the user. */
const HELD_AFTER_MS = 15_000

/**
 * How many reports wait until the user writes to the coordinator (main/services/team-reports.ts): it was
 * stopped, Nexa restarted, a cap is reached. A question is no such report, the user answers it at the helper.
 */
export function heldReports(helpers: readonly SessionMeta[], coordinator: SessionRuntime, runtimeOf: (id: string) => SessionRuntime, now: number): number {
  if (coordinator.status !== 'idle' && coordinator.status !== 'error') return 0
  return helpers.filter((meta) => {
    const report = meta.helper?.report
    if (!report || report.kind === 'question' || now - report.ts <= HELD_AFTER_MS) return false
    // One that works again reports only after that.
    const state = helperState(meta, runtimeOf(meta.id))
    return state !== 'running' && state !== 'waiting'
  }).length
}
