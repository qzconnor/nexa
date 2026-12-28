import type { ProviderId, UserItem } from './chat'

/**
 * Teams of chats: the agent of one chat (the coordinator) starts others as its helpers (the tool
 * `team_start`). A helper is a chat like any other; Nexa keeps whose helper it is (`SessionMeta.helper`) and
 * tells the coordinator when it is done, asks or failed (main/services/team-reports.ts), so that no
 * agent has to remember to answer or to look.
 */

/**
 * `done`: its turn ended with an answer. `error`: it failed or its CLI ended. `limit`: it stopped at its
 * account's limit. `stopped`: the user stopped it, or Nexa quit. `question`: it waits for the user.
 */
export type HelperReportKind = 'done' | 'error' | 'limit' | 'stopped' | 'question'

export interface HelperReport {
  kind: HelperReportKind
  /** Its answer, the error or the question. */
  text: string
  ts: number
}

/** What a chat that helps another keeps about it. */
export interface HelperLink {
  /** The coordinator's chat. */
  of: string
  /** The coordinator gave it something to do and hasn't heard how it ended. */
  awaiting?: boolean
  /** What the coordinator is to hear next. Kept with the chat, so that quitting Nexa doesn't lose it. */
  report?: HelperReport
  /** How its work ended last, once the coordinator was told. */
  last?: HelperReportKind
}

/** One helper a prompt of Nexa's to the coordinator tells about (`UserItem.reports`); what it said is in the prompt. */
export interface HelperReportRef {
  sessionId: string
  title: string
  provider: ProviderId
  kind: HelperReportKind
  /** The worktree it works in. */
  worktree?: { path: string; branch: string }
}

/** Written by the user, not by Nexa or another chat's agent. */
export function isUserPrompt(item: UserItem): boolean {
  return !item.handoff && !item.afterShell && !item.from && !item.reports
}

/** How a report reads after the helper's name. */
export const REPORT_LABELS: Record<HelperReportKind, string> = {
  done: 'ist fertig',
  error: 'ist fehlgeschlagen',
  limit: 'steht am Limit',
  stopped: 'wurde angehalten',
  question: 'wartet auf deine Antwort',
}

/** One report's text in the chat at most: the coordinator reads the rest with chat_read. */
const MAX_REPORT = 8_000

export function clipReport(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > MAX_REPORT ? `${trimmed.slice(0, MAX_REPORT).trimEnd()} …` : trimmed
}

/** The prompt that tells the coordinator, as the chat shows it: Markdown, one part per helper. */
export function reportsText(reports: readonly { title: string; report: HelperReport }[]): string {
  return reports.map(({ title, report }) => [`**${title.replace(/[*_`\\]/g, '\\$&')}** ${REPORT_LABELS[report.kind]}`, report.text].filter(Boolean).join('\n\n')).join('\n\n---\n\n')
}
