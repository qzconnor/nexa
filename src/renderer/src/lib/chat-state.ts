import type { SessionRuntime } from '@shared/chat'

/** What a chat shows at a glance: its CLI works, waits for the user, finished while elsewhere, or failed. */
export type ChatState = 'running' | 'waiting' | 'unread' | 'error' | null

/** The state in words, where its mark alone would leave it to the colour. */
export const STATE_LABELS: Record<NonNullable<ChatState>, string> = {
  running: 'Arbeitet',
  waiting: 'Wartet auf dich',
  unread: 'Neue Antwort',
  error: 'Fehlgeschlagen',
}

/**
 * Agents and shells its CLI runs in the background, also after the turn: they ask and answer later, so
 * the chat shows that it isn't done, without hiding whether it is unread. Null: none.
 */
export function backgroundText(runtime: SessionRuntime): string | null {
  const running = runtime.background
  if (!running) return null
  const agents = running.agents === 1 ? '1 Agent' : running.agents ? `${running.agents} Agents` : ''
  const shells = running.shells === 1 ? '1 Shell' : running.shells ? `${running.shells} Shells` : ''
  return `Im Hintergrund: ${[agents, shells].filter(Boolean).join(', ')}`
}

/**
 * The chat runs: its CLI is up, idle or not, until the chat ends or the app quits. A run comes up with
 * the first prompt, not when the chat is opened, so this is what the user set going. While it starts
 * the process may not count as up yet, the chat runs all the same.
 */
export function isLive(runtime: SessionRuntime): boolean {
  return runtime.connected || runtime.status === 'starting' || runtime.status === 'running' || runtime.status === 'waiting'
}

/**
 * How many chats there are of `chats` (their ids) run, for the sidebar's switch „Alle“/„Aktiv“. Counted from the few
 * runtimes there are: whenever one of them changes this counts again, with hundreds of chats around.
 */
export function liveCount(chats: ReadonlySet<string>, runtimes: Iterable<readonly [string, SessionRuntime]>): number {
  let live = 0
  for (const [id, runtime] of runtimes) if (isLive(runtime) && chats.has(id)) live++
  return live
}

/** What the chats of a folded project, folder or separator show as one. */
export interface GroupState {
  /** One of them works. */
  running: boolean
  /** The most urgent of what the others want: an answer, a look at what failed, at what they finished. */
  signal: 'waiting' | 'error' | 'unread' | null
}

const URGENCY = ['waiting', 'error', 'unread'] as const

/**
 * Both at once when both are there: that one chat still works says nothing about another one having
 * finished meanwhile, which is what one opens the folder for.
 */
export function groupState(states: Iterable<ChatState>): GroupState {
  let running = false
  let signal: GroupState['signal'] = null
  for (const state of states) {
    if (state === 'running') running = true
    else if (state && (signal === null || URGENCY.indexOf(state) < URGENCY.indexOf(signal))) signal = state
  }
  return { running, signal }
}
