import type { ChatItem, ProviderId, TurnContext, TurnItem } from '@shared/chat'
import { buildSourceTree, contextBaseSources, itemSource, SOURCE_SEPARATOR, sourceKey, UNSPLIT_BASE, type ItemSource, type SourceEntry } from '@shared/usage-sources'
import type { UsageContext, UsageRecord, UsageSourceItem } from '@shared/usage-stats'

/**
 * A chat's turns as records for the usage page, with their tokens split by source.
 *
 * The CLIs count tokens per request, not per source. Each request reads the whole context again: the
 * instructions, the tools, every message and every result of a tool so far. So a large result costs
 * once as it comes and again with every request after it, until the context is compacted or cleared.
 * The digest plays the chat through like that: it estimates each item's size from its text, notes
 * which items each request read (a request ends with every call of the model, calls side by side are
 * one), and splits the turn's counted input by what the requests read, its output by what the model
 * wrote. What the items don't explain is the base every request reads: the system prompt, the tools'
 * definitions, memories and skills, split as Claude Code counted them after the turn, else unsplit.
 */

export interface DigestChat {
  sessionId: string
  projectId: string
  /** The folder of the chat, for short file paths. */
  cwd?: string
  /** The chat's model where a turn names none (the CLI's default: empty). */
  model?: string
  /** The account of a turn from before Nexa noted it: the chat's for that CLI. */
  accountOf: (provider: ProviderId) => string | undefined
}

/** Collects the single items behind a source, for turns that ended in a stretch of time. */
export interface DigestCollect {
  /** `sourceKey` of the source; its items and those of the levels below it. */
  prefix: string
  from: number
  to: number
  /** Only turns the filter lets through (provider, account, model). */
  accept?: (record: UsageRecord) => boolean
}

export interface DigestResult {
  records: UsageRecord[]
  /** With `collect`: the items behind the source, each with the tokens of all turns it was in. */
  items?: UsageSourceItem[]
}

/** Calls of the model side by side (in one answer) start within this of each other. */
const BATCH_MS = 2000

/** What a part of the context holds: tokens by source, and by item for those collected. */
interface Held {
  bySource: Map<string, number>
  byItem: Map<string, number>
}

const holding = (): Held => ({ bySource: new Map(), byItem: new Map() })

/** How far estimates are trusted to be off from what Claude Code counted: they are scaled within this. */
const CALIBRATION = { min: 0.5, max: 2.5 }

export function digestChat(items: readonly ChatItem[], chat: DigestChat, collect?: DigestCollect): DigestResult {
  const records: UsageRecord[] = []
  const matches = (key: string) => !!collect && (key === collect.prefix || key.startsWith(collect.prefix + SOURCE_SEPARATOR))
  const collected = new Map<string, UsageSourceItem>()
  const infoOf = new Map<string, { path: string[]; label: string; ts: number; promptId?: string }>()

  // The parts Claude Code counted, the first ones known for the turns before any were.
  let parts: TurnContext | undefined = items.find((i): i is TurnItem => i.kind === 'turn' && !!i.context?.parts)?.context
  // How the estimates compare to Claude Code's count of the conversation, as last known.
  let calibration = 1

  // The context: what stays (by source), what stays only for the turn (thinking).
  // Summed as it comes: a long chat's context has thousands of items, and every request reads them all.
  let context = holding()
  let turnOnly = holding()
  // The turn so far.
  let start: number | null = null
  let readBy = new Map<string, number>()
  let wroteBy = new Map<string, number>()
  let readByItem = new Map<string, number>()
  let wroteByItem = new Map<string, number>()
  let requests = 0
  let due = false
  let lastCall: number | null = null
  let prompts = 0
  let toolCalls = 0
  let compactions = 0
  let waitMs = 0
  let waitEstimated = false
  let promptId: string | undefined

  const add = (map: Map<string, number>, key: string, tokens: number) => map.set(key, (map.get(key) ?? 0) + tokens)
  const request = () => {
    requests++
    for (const held of [context, turnOnly]) {
      for (const [key, tokens] of held.bySource) add(readBy, key, tokens)
      for (const [itemId, tokens] of held.byItem) add(readByItem, itemId, tokens)
    }
    due = false
  }
  const contextTokens = () => [...context.bySource.values()].reduce((sum, tokens) => sum + tokens, 0)

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    if (item.kind === 'interaction' && start !== null) {
      // How long the turn waited for the user; before Nexa noted it, until whatever came next.
      const end = item.endedAt ?? items.slice(i + 1).find((next) => next.ts > item.ts)?.ts
      if (!item.endedAt) waitEstimated = true
      if (end && end > item.ts) waitMs += end - item.ts
      continue
    }
    if (item.kind === 'tool' || item.kind === 'agent') {
      if (start === null) start = item.ts
      // A subagent's own calls count as calls; its context is its own. The user's `!` commands don't.
      if (item.kind === 'tool' && !item.byUser) toolCalls++
    }
    if (item.kind === 'notice') {
      if (item.cleared) {
        context = holding()
        turnOnly = holding()
        continue
      }
      if (item.compaction) {
        compactions++
        context = holding()
      }
    }
    if (item.kind === 'turn') {
      const record = finishTurn(item)
      if (record) records.push(record)
      continue
    }
    if (item.parentId) continue
    const source = itemSource(item, chat.cwd)
    if (!source) continue
    if (item.kind === 'user') {
      if (start === null) start = item.ts
      if (!item.handoff && !item.afterShell) {
        prompts++
        promptId = item.id
      }
      due = true
    } else if (start === null) {
      start = item.ts
    }
    const key = sourceKey(source.path)
    const own = matches(key) ? item.id : undefined
    if (own) infoOf.set(item.id, { path: source.path, label: source.label, ts: item.ts, promptId })
    if (source.written > 0 || source.call) {
      // The model wrote this: a request came first, unless it is the next call of the same answer.
      const startedAt = item.kind === 'tool' || item.kind === 'agent' ? item.startedAt : item.ts
      const sameAnswer = source.call && lastCall !== null && Math.abs(startedAt - lastCall) < BATCH_MS
      if (due && !sameAnswer) request()
      if (requests === 0) request()
      add(wroteBy, key, source.written)
      if (own) add(wroteByItem, own, source.written)
    }
    if (source.read > 0) {
      const held = source.turnOnly ? turnOnly : context
      add(held.bySource, key, source.read)
      if (own) add(held.byItem, own, source.read)
    }
    if (source.call) {
      lastCall = item.kind === 'tool' || item.kind === 'agent' ? item.startedAt : item.ts
      // Its result goes to the model with the next request.
      due = true
    }
  }
  return { records, items: collect ? [...collected.values()].sort((a, b) => b.tokens - a.tokens) : undefined }

  function finishTurn(turn: TurnItem): UsageRecord | null {
    if (turn.parentId) return null
    // A turn with nothing in it (a compaction of its own, an error at once) read its prompt once.
    if (requests === 0 && (context.bySource.size || turnOnly.bySource.size)) request()
    if (turn.context?.parts) {
      parts = turn.context
      const counted = turn.context.parts.messages
      const estimated = contextTokens()
      if (counted && estimated > 0) calibration = Math.min(CALIBRATION.max, Math.max(CALIBRATION.min, counted / estimated))
    }
    const simulatedRead = [...readBy.values()].reduce((a, b) => a + b, 0) * calibration
    const simulatedWrote = [...wroteBy.values()].reduce((a, b) => a + b, 0)
    const measured = turn.inputTokens !== undefined || turn.outputTokens !== undefined
    const input = measured ? (turn.inputTokens ?? 0) : Math.round(simulatedRead)
    const output = measured ? (turn.outputTokens ?? 0) : Math.round(simulatedWrote)

    const readScale = simulatedRead > input && simulatedRead > 0 ? (input / simulatedRead) * calibration : calibration
    const base = measured ? Math.max(0, input - simulatedRead) : 0
    const writeScale = simulatedWrote > 0 ? output / simulatedWrote : 0
    const sources: Record<string, number> = {}
    const put = (key: string, tokens: number) => {
      if (tokens > 0) sources[key] = (sources[key] ?? 0) + tokens
    }
    for (const [key, tokens] of readBy) put(key, tokens * readScale)
    for (const [key, tokens] of wroteBy) put(key, tokens * writeScale)
    // Output with no text to it: thinking the CLI doesn't show.
    if (output > 0 && simulatedWrote === 0) put(sourceKey(['messages', 'Gedanken']), output)
    if (base > 0) {
      const split = contextBaseSources(turn.context ?? parts)
      const total = split ? [...split.values()].reduce((a, b) => a + b, 0) : 0
      if (split && total > 0) for (const [key, tokens] of split) put(key, (base * tokens) / total)
      else put(sourceKey(UNSPLIT_BASE), base)
    }
    for (const key of Object.keys(sources)) sources[key] = Math.round(sources[key]!)

    const ended = turn.ts
    const began = start ?? turn.ts - (turn.durationMs ?? 0)
    const record: UsageRecord = {
      id: turn.id,
      sessionId: chat.sessionId,
      projectId: chat.projectId,
      provider: turn.provider,
      accountId: turn.accountId ?? chat.accountOf(turn.provider),
      model: turn.model || chat.model || undefined,
      start: began,
      ts: ended,
      durationMs: turn.durationMs ?? Math.max(0, ended - began),
      waitMs: Math.min(waitMs, turn.durationMs ?? waitMs),
      ...(waitEstimated && waitMs > 0 ? { waitEstimated: true } : {}),
      status: turn.status,
      ...(turn.limit ? { limit: true } : {}),
      input,
      output,
      ...(turn.cacheReadTokens !== undefined ? { cacheRead: turn.cacheReadTokens } : {}),
      ...(turn.cacheWriteTokens !== undefined ? { cacheWrite: turn.cacheWriteTokens } : {}),
      ...(turn.costUsd !== undefined ? { costUsd: turn.costUsd } : {}),
      ...(!measured ? { estimated: true } : {}),
      prompts,
      toolCalls,
      compactions,
      ...(turn.context ? { context: { used: turn.context.used, window: turn.context.window } } : {}),
      sources,
    }
    if (collect && ended >= collect.from && ended <= collect.to && (collect.accept?.(record) ?? true)) {
      for (const [itemId, info] of infoOf) {
        const tokens = (readByItem.get(itemId) ?? 0) * readScale + (wroteByItem.get(itemId) ?? 0) * writeScale
        if (!(tokens > 0)) continue
        const known = collected.get(itemId)
        if (known) known.tokens += Math.round(tokens)
        else collected.set(itemId, { sessionId: chat.sessionId, itemId, promptId: info.promptId, path: info.path, label: info.label, tokens: Math.round(tokens), ts: info.ts })
      }
    }
    // The next turn.
    start = null
    readBy = new Map()
    wroteBy = new Map()
    readByItem = new Map()
    wroteByItem = new Map()
    requests = 0
    due = false
    lastCall = null
    prompts = 0
    toolCalls = 0
    compactions = 0
    waitMs = 0
    waitEstimated = false
    turnOnly = holding()
    // Only items that may still be read again stay collected.
    if (collect) {
      for (const id of [...infoOf.keys()]) if (!context.byItem.has(id)) infoOf.delete(id)
    }
    return record
  }
}

/** How far the items' sizes are scaled up to what Claude Code counted for the conversation at most. */
const MAX_CONTEXT_SCALE = 3

/** What a chat's CLI counted of its context: all of it, or by part (Claude Code). */
export interface CountedContext {
  used: number
  window: number
  source: UsageContext['source']
  at: number
  context?: TurnContext
  buffer?: number
  free?: number
  compactAt?: number
}

/**
 * What a chat's context holds now by source: the parts the CLI counted as they are (Claude Code), the
 * conversation by its items, scaled to what the CLI counted for it. Where the CLI counts only the
 * whole (Codex, Antigravity), what the items don't explain is the base.
 */
export function contextOfChat(items: readonly ChatItem[], chat: Pick<DigestChat, 'sessionId' | 'cwd'>, counted: CountedContext, provider: ProviderId): UsageContext {
  // The items the CLI still knows: since the last clearing or compaction (whose summary stays).
  let from = 0
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!
    if (item.kind === 'notice' && (item.cleared || item.compaction)) {
      from = item.cleared ? i + 1 : i
      break
    }
  }
  const lastTurn = items.findLastIndex((i) => i.kind === 'turn')
  const entries: SourceEntry[] = []
  let promptId: string | undefined
  for (let i = from; i < items.length; i++) {
    const item = items[i]!
    if (item.parentId) continue
    if (item.kind === 'user' && !item.handoff && !item.afterShell) promptId = item.id
    const source: ItemSource | null = itemSource(item, chat.cwd)
    if (!source || source.read <= 0) continue
    // Thinking of turns that ended: the next requests leave it out.
    if (source.turnOnly && i < lastTurn) continue
    entries.push({ path: source.path, tokens: source.read, basis: 'estimated', item: { label: source.label, sessionId: chat.sessionId, itemId: item.id, promptId, ts: item.ts } })
  }
  const estimated = entries.reduce((sum, e) => sum + e.tokens, 0)
  const base = contextBaseSources(counted.context)
  const conversation = counted.context?.parts?.messages
  let scale: number
  if (base && conversation !== undefined) {
    // Claude Code counted the parts: they stand as counted, the conversation is split by its items.
    // Far more than the items explain (a conversation older than the chat in Nexa): the rest unassigned.
    scale = estimated > 0 ? Math.min(MAX_CONTEXT_SCALE, conversation / estimated) : 0
    const rest = Math.round(conversation - estimated * scale)
    if (rest > 0) entries.push({ path: ['messages', 'Nicht zugeordnet'], tokens: rest, basis: 'estimated' })
    for (const [key, tokens] of base) entries.push({ path: key.split(SOURCE_SEPARATOR), tokens, basis: 'measured' })
  } else {
    scale = estimated > counted.used && estimated > 0 ? counted.used / estimated : 1
    const rest = Math.round(counted.used - estimated * scale)
    if (rest > 0) entries.push({ path: [...UNSPLIT_BASE], tokens: rest, basis: 'estimated' })
  }
  for (const entry of entries) if (entry.basis === 'estimated' && entry.item) entry.tokens = Math.round(entry.tokens * scale)
  return {
    sessionId: chat.sessionId,
    provider,
    used: counted.used,
    window: counted.window,
    source: counted.source,
    at: counted.at,
    ...(counted.buffer !== undefined ? { buffer: counted.buffer } : {}),
    ...(counted.free !== undefined ? { free: counted.free } : {}),
    ...(counted.compactAt !== undefined ? { compactAt: counted.compactAt } : {}),
    nodes: buildSourceTree(entries),
  }
}
