import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionRuntime, UserItem } from '@shared/chat'
import type { HelperLink, HelperReportRef } from '@shared/team'
import type { SessionMeta } from '@shared/types'
import { MAX_TEAM_CHAIN, REPORT_BATCH_MS, TeamReports } from './team-reports'

type Listener = (...args: never[]) => void

/** The sessions as TeamReports sees them: a coordinator `boss` and its helpers, all idle unless told otherwise. */
function team(helpers: Record<string, Partial<HelperLink>>, restarted = false) {
  const listeners = new Map<string, Listener[]>()
  const metas = [
    { id: 'boss', title: 'Plan', provider: 'claude' },
  ] as SessionMeta[]
  const start = () =>
    metas.push(...Object.entries(helpers).map(([id, link]) => ({ id, title: `Helfer ${id}`, provider: 'codex', helper: { of: 'boss', awaiting: true, ...link } }) as SessionMeta))
  if (restarted) start()
  const runtimes: Record<string, Partial<SessionRuntime>> = {}
  const sent: { id: string; text: string; reports: HelperReportRef[]; chain: number }[] = []
  const notices: string[] = []
  const state = { chain: 1, usageReached: false, fail: false, background: 0, enabled: true }
  const runtimeOf = (id: string) => ({ status: 'idle', error: null, ...runtimes[id] }) as SessionRuntime
  const reports = new TeamReports({
    enabled: () => state.enabled,
    sessions: {
      on: (event: string, listener: Listener) => {
        listeners.set(event, [...(listeners.get(event) ?? []), listener])
        return () => {}
      },
      list: () => metas,
      runtimeOf,
      isWorking: (id: string) => ['running', 'waiting', 'starting'].includes(runtimeOf(id).status),
      backgroundAgents: () => state.background,
      chainOf: () => state.chain,
      setHelper: (id: string, helper: HelperLink) => void (metas.find((m) => m.id === id)!.helper = helper),
      sendReports: async (id: string, text: string, refs: HelperReportRef[], chain: number) => {
        if (state.fail) throw new Error('kaputt')
        sent.push({ id, text, reports: refs, chain })
      },
      notice: (_id: string, text: string, detail?: string) => void notices.push(`${text}: ${detail}`),
      teamUsageReached: () => state.usageReached,
    } as never,
  })
  reports.init()
  if (!restarted) start()
  const emit = (event: string, ...args: unknown[]) => listeners.get(event)?.forEach((l) => l(...(args as never[])))
  return {
    reports,
    metas,
    sent,
    notices,
    state,
    emit,
    helper: (id: string) => metas.find((m) => m.id === id)!.helper,
    done: (id: string, answer: string, error?: string) => emit('attention', id, { kind: 'done', provider: 'codex', accountId: 'a', busyMs: 1, answer, error }),
    ask: (id: string) => {
      runtimes[id] = { status: 'waiting' }
      emit('attention', id, { kind: 'input', provider: 'codex', itemId: 'i', request: { type: 'permission', toolName: 'Bash', title: 'Befehl ausführen', detail: 'npm i', options: [] } })
    },
    set: (id: string, runtime: Partial<SessionRuntime>) => {
      runtimes[id] = runtime
      emit('event', { type: 'runtime', sessionId: id, runtime: runtimeOf(id) })
    },
    write: (patch: Partial<UserItem> = {}) => emit('event', { type: 'item', sessionId: 'boss', item: { kind: 'user', id: 'u', ts: 1, provider: 'claude', text: 'Weiter', ...patch } }),
    wait: () => vi.advanceTimersByTimeAsync(REPORT_BATCH_MS + 1),
  }
}

describe('TeamReports', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('tells the coordinator of several helpers at once, and of each only once', async () => {
    const t = team({ a: {}, b: {} })
    t.done('a', 'Zwei Fehler')
    await vi.advanceTimersByTimeAsync(1_000)
    t.done('b', '', 'Netz weg')
    await t.wait()

    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toMatchObject({ id: 'boss', chain: 2, reports: [{ sessionId: 'a', kind: 'done' }, { sessionId: 'b', kind: 'error' }] })
    expect(t.sent[0]!.text).toBe('**Helfer a** ist fertig\n\nZwei Fehler\n\n---\n\n**Helfer b** ist fehlgeschlagen\n\nNetz weg')
    expect(t.helper('a')).toEqual({ of: 'boss', last: 'done' })
    // The user goes on with the helper: nothing the coordinator waits for.
    t.done('a', 'Noch was')
    await t.wait()
    expect(t.sent).toHaveLength(1)
  })

  it('waits for a helper that works again or whose agents run in the background', async () => {
    const t = team({ a: {} })
    t.state.background = 1
    t.done('a', 'Vorläufig')
    await t.wait()
    expect(t.sent).toEqual([])
    t.state.background = 0
    t.set('a', { status: 'running' })
    await t.wait()
    expect(t.sent).toEqual([])
    t.done('a', 'Endgültig')
    t.set('a', { status: 'idle' })
    await t.wait()
    expect(t.sent.map((s) => s.text)).toEqual(['**Helfer a** ist fertig\n\nEndgültig'])
  })

  it('wakes nobody for a question alone, but passes it on into a running turn', async () => {
    const t = team({ a: {} })
    t.ask('a')
    await t.wait()
    expect(t.sent).toEqual([])
    t.set('boss', { status: 'running' })
    await t.wait()
    expect(t.sent).toMatchObject([{ text: '**Helfer a** wartet auf deine Antwort\n\nBefehl ausführen\nnpm i', reports: [{ kind: 'question' }] }])
    // Its end is still to come.
    expect(t.helper('a')).toEqual({ of: 'boss', awaiting: true })
  })

  it('forgets a question the user answered meanwhile', async () => {
    const t = team({ a: {} })
    t.ask('a')
    t.set('a', { status: 'running' })
    t.set('boss', { status: 'running' })
    await t.wait()
    expect(t.sent).toEqual([])
    expect(t.helper('a')).toEqual({ of: 'boss', awaiting: true })
  })

  it('leaves a coordinator that asks its user or waits for its limit alone until it is free', async () => {
    const t = team({ a: {} })
    t.set('boss', { status: 'waiting' })
    t.done('a', 'Fertig')
    await t.wait()
    t.set('boss', { status: 'idle', resume: { at: 1 } as never })
    await t.wait()
    expect(t.sent).toEqual([])
    t.set('boss', { status: 'idle' })
    await t.wait()
    expect(t.sent).toHaveLength(1)
  })

  it('reports a helper at its limit that goes on by itself, and later its end', async () => {
    const t = team({ a: {} })
    t.set('a', { status: 'idle', resume: { at: 1 } as never })
    t.emit('attention', 'a', { kind: 'limit', provider: 'codex', accountId: 'a', message: 'Limit' })
    await t.wait()
    t.set('a', { status: 'idle' })
    t.done('a', 'Doch fertig')
    await t.wait()
    expect(t.sent.map((s) => s.reports[0]!.kind)).toEqual(['limit', 'done'])
  })

  it('does not wake a coordinator the user stopped until they write, and says so once', async () => {
    const t = team({ a: {}, b: {} })
    t.emit('ended', 'boss', null)
    t.done('a', 'Fertig')
    await t.wait()
    t.done('b', 'Auch')
    await t.wait()
    expect(t.sent).toEqual([])
    expect(t.notices).toEqual(['Eine Meldung eines Helfers wartet: Du hast den Chat angehalten. Schreib dem Chat, dann geht es mit ihnen weiter.'])

    // Another chat's agent is not the user.
    t.write({ from: { sessionId: 'x', title: 'X', provider: 'codex' } })
    await t.wait()
    expect(t.sent).toEqual([])
    t.write()
    await t.wait()
    expect(t.sent).toMatchObject([{ reports: [{ sessionId: 'a' }, { sessionId: 'b' }] }])
  })

  it('stops a team that talked too long without the user, and starts counting anew once they write', async () => {
    const t = team({ a: {} })
    t.state.chain = MAX_TEAM_CHAIN
    t.done('a', 'Runde 31')
    await t.wait()
    expect(t.sent).toEqual([])
    expect(t.notices).toHaveLength(1)
    t.write()
    await t.wait()
    expect(t.sent).toMatchObject([{ chain: 1 }])
  })

  it('holds the reports while the account is used up to the cap', async () => {
    const t = team({ a: {} })
    t.state.usageReached = true
    t.done('a', 'Fertig')
    await t.wait()
    expect(t.sent).toEqual([])
    expect(t.notices[0]).toContain('Obergrenze')
  })

  it('keeps a report the coordinator could not take', async () => {
    const t = team({ a: {} })
    t.state.fail = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    t.done('a', 'Fertig')
    await t.wait()
    warn.mockRestore()
    expect(t.helper('a')?.report?.text).toBe('Fertig')
    t.state.fail = false
    await t.wait()
    expect(t.sent).toEqual([])
    t.write()
    await t.wait()
    expect(t.sent).toHaveLength(1)
  })

  it('after a restart reports what was open once the user writes', async () => {
    const t = team({ a: {}, b: { awaiting: true, report: { kind: 'done', text: 'Fertig', ts: 1 } }, c: { awaiting: false } }, true)
    t.set('boss', { status: 'idle' })
    await t.wait()
    expect(t.sent).toEqual([])
    t.write()
    await t.wait()
    expect(t.sent[0]!.reports.map((r) => `${r.sessionId} ${r.kind}`)).toEqual(['a stopped', 'b done'])
  })

  it('is silent while helpers are switched off', async () => {
    const t = team({ a: {} })
    t.state.enabled = false
    t.done('a', 'Fertig')
    await t.wait()
    expect(t.sent).toEqual([])
  })
})
