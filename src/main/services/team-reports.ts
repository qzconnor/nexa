import type { InteractionRequest } from '@shared/chat'
import { clipReport, isUserPrompt, reportsText, type HelperReport, type HelperReportRef } from '@shared/team'
import type { SessionMeta } from '@shared/types'
import type { SessionService } from './session-service'

/** Reports that come this close together wake the coordinator once. */
export const REPORT_BATCH_MS = 5_000
/**
 * Messages in a row between a coordinator and its helpers without the user, reports included: about
 * fifteen rounds of giving work and hearing back. Then the team waits for the user.
 */
export const MAX_TEAM_CHAIN = 30

export interface TeamReportsDeps {
  sessions: Pick<SessionService, 'on' | 'list' | 'runtimeOf' | 'isWorking' | 'backgroundAgents' | 'chainOf' | 'setHelper' | 'sendReports' | 'notice' | 'teamUsageReached'>
  /** Helpers are switched on (`tools.teams`, with the chat tools). */
  enabled: () => boolean
  now?: () => number
  /** Shorter in tests. */
  batchMs?: number
}

/** Why the coordinator isn't told on its own any more, until the user writes to it. */
type Hold = 'stopped' | 'chain' | 'usage' | 'limit' | 'failed' | 'restart'

const HELD_NOTICE: Record<Hold, string> = {
  stopped: 'Du hast den Chat angehalten.',
  chain: 'Der Koordinator und seine Helfer haben sich lange ohne dich abgestimmt.',
  usage: 'Das Limit des Accounts ist bis zur Obergrenze für Helfer verbraucht.',
  limit: 'Der Chat steht am Limit seines Accounts.',
  failed: 'Der Chat ließ sich nicht starten.',
  restart: 'Nexa wurde neu gestartet.',
}

/** What a helper asks its user, in a line. */
export function questionText(request: InteractionRequest): string {
  switch (request.type) {
    case 'question':
      return request.questions.map((q) => q.question).join('\n')
    case 'plan':
      return 'Freigabe seines Plans'
    case 'elicitation':
      return request.message
    case 'permission':
      return [request.title, request.detail].filter(Boolean).join('\n')
    default:
      return request.title
  }
}

/**
 * Tells a coordinator how its helpers fared (shared/team.ts). The events are Nexa's own: a helper that
 * crashes, is stopped or forgets to answer is reported all the same. A report waits with the helper
 * (`HelperLink.report`) until the coordinator can take it, several go together as one prompt, and:
 *
 * - A question of a helper is the user's to answer: it goes along with other reports or into a turn that
 *   runs, but starts none.
 * - The user's stop holds for the team: a coordinator they stopped isn't woken before they write again,
 *   nor after a restart of Nexa, past `MAX_TEAM_CHAIN`, or once its account's limit is used up as far as
 *   the user lets teams go.
 */
export class TeamReports {
  /** The helpers with a report on its way, by coordinator. */
  private readonly pending = new Map<string, Set<string>>()
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private readonly held = new Map<string, { why: Hold; told: boolean }>()
  /** Coordinators the user wrote to since a hold: their chain starts anew with the next report. */
  private readonly released = new Set<string>()
  private readonly sending = new Set<string>()
  private readonly offs: (() => void)[] = []
  private readonly now: () => number

  constructor(private readonly deps: TeamReportsDeps) {
    this.now = deps.now ?? Date.now
  }

  init(): void {
    const { sessions } = this.deps
    for (const meta of sessions.list()) {
      const helper = meta.helper
      if (!helper?.awaiting && !helper?.report) continue
      // It worked, or waited for an answer, when Nexa ended: its CLI went with it.
      if (helper.awaiting && (!helper.report || helper.report.kind === 'question')) {
        sessions.setHelper(meta.id, { ...helper, report: { kind: 'stopped', text: 'Nexa wurde beendet, während er arbeitete.', ts: this.now() } })
      }
      this.note(helper.of, meta.id)
      this.held.set(helper.of, { why: 'restart', told: false })
    }
    this.offs.push(
      sessions.on('attention', (id, attention) => {
        if (attention.kind === 'done') this.report(id, attention.error ? 'error' : 'done', attention.error ?? attention.answer ?? '')
        else if (attention.kind === 'limit') {
          this.report(id, 'limit', attention.message ?? '')
          // A coordinator at its own limit: waking it would only run into it again.
          if (!this.held.has(id)) this.held.set(id, { why: 'limit', told: false })
        } else this.report(id, 'question', questionText(attention.request))
      }),
      sessions.on('ended', (id, error) => {
        this.report(id, error ? 'error' : 'stopped', error ?? '')
        if (!error) this.held.set(id, { why: 'stopped', told: false })
      }),
      sessions.on('event', (event) => {
        if (event.type === 'item' && event.item.kind === 'user' && isUserPrompt(event.item) && !event.item.undelivered && this.held.delete(event.sessionId)) {
          this.released.add(event.sessionId)
          this.schedule(event.sessionId)
        } else if (event.type === 'runtime') {
          // The coordinator can take reports again, or a helper's agents in the background are done.
          this.schedule(event.sessionId)
          for (const [coordinator, helpers] of this.pending) if (helpers.has(event.sessionId)) this.schedule(coordinator)
        }
      }),
    )
  }

  dispose(): void {
    for (const off of this.offs.splice(0)) off()
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  private meta(id: string): SessionMeta | undefined {
    return this.deps.sessions.list().find((s) => s.id === id)
  }

  private note(coordinator: string, helper: string): void {
    const helpers = this.pending.get(coordinator) ?? new Set()
    helpers.add(helper)
    this.pending.set(coordinator, helpers)
  }

  private report(id: string, kind: HelperReport['kind'], text: string): void {
    const helper = this.meta(id)?.helper
    // Only what the coordinator waits for: a helper the user goes on with is theirs.
    if (!helper?.awaiting) return
    this.deps.sessions.setHelper(id, { ...helper, report: { kind, text: clipReport(text), ts: this.now() } })
    this.note(helper.of, id)
    this.schedule(helper.of)
  }

  private schedule(coordinator: string): void {
    if (this.timers.has(coordinator) || !this.pending.get(coordinator)?.size) return
    const timer = setTimeout(() => {
      this.timers.delete(coordinator)
      void this.flush(coordinator)
    }, this.deps.batchMs ?? REPORT_BATCH_MS)
    timer.unref?.()
    this.timers.set(coordinator, timer)
  }

  /** The coordinator's helpers whose report can go now. One that works again reports when that is done. */
  private ready(coordinator: string): { meta: SessionMeta; report: HelperReport }[] {
    const { sessions } = this.deps
    const helpers = this.pending.get(coordinator)!
    const ready: { meta: SessionMeta; report: HelperReport }[] = []
    for (const id of [...helpers]) {
      const meta = this.meta(id)
      const link = meta?.helper
      if (!meta || !link?.report) {
        helpers.delete(id)
        continue
      }
      if (link.report.kind === 'question') {
        if (sessions.runtimeOf(id)?.status === 'waiting') ready.push({ meta, report: link.report })
        else {
          // Answered meanwhile.
          helpers.delete(id)
          sessions.setHelper(id, { of: link.of, awaiting: true })
        }
      } else if (!sessions.isWorking(id) && !sessions.backgroundAgents(id)) {
        ready.push({ meta, report: link.report })
      }
    }
    return ready
  }

  private async flush(coordinator: string): Promise<void> {
    const { sessions } = this.deps
    if (this.sending.has(coordinator) || !this.deps.enabled()) return
    const own = this.meta(coordinator)
    if (!own) {
      this.pending.delete(coordinator)
      return
    }
    if (own.archived) return
    const ready = this.ready(coordinator)
    if (!ready.length) return
    const runtime = sessions.runtimeOf(coordinator)
    const running = runtime?.status === 'running'
    // A question alone is no reason to wake it.
    if (!running && ready.every(({ report }) => report.kind === 'question')) return
    // Asking its user, starting, failed, waiting for its limit's reset: its next runtime event looks again.
    if (!runtime || (!running && runtime.status !== 'idle') || runtime.compactingSince || runtime.resume) return
    const chain = this.released.has(coordinator) ? 1 : Math.max(...ready.map(({ meta }) => sessions.chainOf(meta.id))) + 1
    if (!this.held.has(coordinator)) {
      if (chain > MAX_TEAM_CHAIN) this.held.set(coordinator, { why: 'chain', told: false })
      else if (!running && sessions.teamUsageReached(coordinator)) this.held.set(coordinator, { why: 'usage', told: false })
    }
    const hold = this.held.get(coordinator)
    if (hold) return this.tellHeld(coordinator, hold, ready.length)

    this.sending.add(coordinator)
    const before = ready.map(({ meta }) => ({ id: meta.id, helper: meta.helper! }))
    for (const { meta, report } of ready) {
      this.pending.get(coordinator)?.delete(meta.id)
      // At a limit it may go on by itself, a question gets its answer: both still have an end to report.
      const goesOn = report.kind === 'question' || !!sessions.runtimeOf(meta.id)?.resume
      sessions.setHelper(meta.id, { of: coordinator, ...(goesOn ? { awaiting: true } : { last: report.kind }) })
    }
    const refs: HelperReportRef[] = ready.map(({ meta, report }) => ({
      sessionId: meta.id,
      title: meta.title,
      provider: meta.provider,
      kind: report.kind,
      ...(meta.worktree ? { worktree: { path: meta.worktree.path, branch: meta.worktree.branch } } : {}),
    }))
    try {
      await sessions.sendReports(coordinator, reportsText(ready.map(({ meta, report }) => ({ title: meta.title, report }))), refs, chain)
      this.released.delete(coordinator)
    } catch (error) {
      console.warn('[team] reports not delivered', error)
      // Kept for when the user writes: trying again would start the CLI that just failed over and over.
      for (const { id, helper } of before) {
        if (this.meta(id)?.helper?.report) continue
        sessions.setHelper(id, helper)
        this.note(coordinator, id)
      }
      this.held.set(coordinator, { why: 'failed', told: false })
    } finally {
      this.sending.delete(coordinator)
    }
    this.schedule(coordinator)
  }

  private tellHeld(coordinator: string, hold: { why: Hold; told: boolean }, reports: number): void {
    if (hold.told) return
    hold.told = true
    this.deps.sessions.notice(
      coordinator,
      reports === 1 ? 'Eine Meldung eines Helfers wartet' : `${reports} Meldungen der Helfer warten`,
      `${HELD_NOTICE[hold.why]} Schreib dem Chat, dann geht es mit ihnen weiter.`,
    )
  }
}
