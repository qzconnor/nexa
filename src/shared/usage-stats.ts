import type { ProviderId, TurnItem } from './chat'
import type { UsageWindow } from './types'
import type { ForecastCurves } from './usage-forecast'
import type { UsageReading } from './usage-history'

/**
 * What the usage page reads from the main process: a record per turn of every chat (the facts it
 * filters, groups and sums), the sources of their tokens down to single calls, the context of a chat,
 * and the readings of a limit window with its forecast.
 */

/** A turn of a chat with what it used. Tokens and times as the CLI counted them, `sources` estimated. */
export interface UsageRecord {
  /** The turn item's id. */
  id: string
  sessionId: string
  projectId: string
  provider: ProviderId
  accountId?: string
  model?: string
  /** When the turn began (its prompt) and ended. */
  start: number
  ts: number
  /** How long the turn ran, and how much of it waited for the user (questions, permissions). */
  durationMs: number
  waitMs: number
  /** `waitMs` is an estimate: questions before Nexa noted when they were answered. */
  waitEstimated?: boolean
  status: TurnItem['status']
  limit?: boolean
  /** All input of the turn's requests (prompt cache included) and their output. */
  input: number
  output: number
  /** Of `input`: read from and written to the prompt cache; unset where the CLI doesn't tell. */
  cacheRead?: number
  cacheWrite?: number
  /** What the turn would cost at the API's prices, as the CLI reports it (Claude). */
  costUsd?: number
  /** The CLI reported no tokens: `input` and `output` are estimates from the texts. */
  estimated?: boolean
  /** Prompts of the user in the turn (also those sent while it worked). */
  prompts: number
  toolCalls: number
  compactions: number
  /** The context at the turn's end, as the CLI counted it. */
  context?: { used: number; window: number }
  /** The turn's tokens (input and output) by source (`sourceKey`): estimated. */
  sources: Record<string, number>
}

export interface UsageRecordsQuery {
  from: number
  to: number
}

export interface UsageRecordsResult {
  records: UsageRecord[]
  /** The chats and projects the records name, also those the sidebar doesn't show (archived). */
  chats: Record<string, { title: string; projectId: string }>
  projects: Record<string, { name: string }>
  /** When it was put together. */
  at: number
}

/** Which records count: none set, all of them. */
export interface UsageFilter {
  providers?: ProviderId[]
  accounts?: string[]
  models?: string[]
  projects?: string[]
  chats?: string[]
}

/** The single items behind a source (its calls, its messages), for a level of the tree opened. */
export interface UsageSourceItemsQuery extends UsageRecordsQuery {
  filter: UsageFilter
  /** The source, category first. */
  path: string[]
  limit?: number
}

export interface UsageSourceItem {
  sessionId: string
  itemId: string
  /** The prompt the item answers: the chat opens there. */
  promptId?: string
  /** The item's full path (it may lie a level below the one asked for). */
  path: string[]
  label: string
  tokens: number
  ts: number
}

/** A node of a tree of sources: a category, a level below it, or a single item. */
export interface SourceNode {
  /** `sourceKey` of its path; an item's adds its id. */
  id: string
  label: string
  tokens: number
  /** `measured`: the CLI counted it; `estimated`: from the texts; `mixed`: some of each. */
  basis: 'measured' | 'estimated' | 'mixed'
  children?: SourceNode[]
  /** How many items it stands for. */
  count?: number
  /** A single item: where it is. */
  item?: { sessionId: string; itemId: string; promptId?: string; ts: number }
}

/** What a chat's context holds now, by source (the context tile). */
export interface UsageContext {
  sessionId: string
  provider: ProviderId
  used: number
  window: number
  /** `live`: counted by the running CLI just now; `turn`: at the end of the last turn; `estimate`: only the total is known. */
  source: 'live' | 'turn' | 'estimate'
  at: number
  /** Kept free for compacting, and left, as the CLI counts them (Claude). */
  buffer?: number
  free?: number
  compactAt?: number
  /** The sources (categories first), together `used`. */
  nodes: SourceNode[]
}

/** A limit window's readings and its forecast's curves (the forecast tile). */
export interface UsageWindowHistory {
  accountId: string
  window: UsageWindow
  readings: UsageReading[]
  curves: ForecastCurves | null
  /** The backtest over past windows: each horizon's weight and how far off the forecasts were. */
  backtest: { weights: Record<string, number>; mae: number | null; samples: number; leadMs: number } | null
  /** Hours of readings the usual hours were learned from; null: too few yet. */
  profileHours: number | null
}
