import { describe, expect, it } from 'vitest'
import type { ChatItem, ToolItem, TurnItem } from '@shared/chat'
import { sourceKey } from '@shared/usage-sources'
import { contextOfChat, digestChat } from './usage-digest'

const chat = { sessionId: 's', projectId: 'p', cwd: 'C:\\work', accountOf: () => 'acc' }
const base = { provider: 'claude' as const }
const user = (id: string, ts: number, text: string): ChatItem => ({ ...base, kind: 'user', id, ts, text })
const answer = (id: string, ts: number, text: string): ChatItem => ({ ...base, kind: 'assistant', id, ts, text })
const tool = (id: string, ts: number, fields: Partial<ToolItem>): ChatItem => ({
  ...base,
  kind: 'tool',
  id,
  ts,
  tool: 'mcp',
  name: 'mcp__nexa__browser_snapshot',
  server: 'nexa',
  title: 'browser snapshot',
  status: 'done',
  startedAt: ts,
  endedAt: ts + 100,
  ...fields,
})
const turn = (id: string, ts: number, fields: Partial<TurnItem> = {}): ChatItem => ({ ...base, kind: 'turn', id, ts, status: 'done', durationMs: 5000, ...fields })

const sum = (sources: Record<string, number>) => Object.values(sources).reduce((a, b) => a + b, 0)
const SNAPSHOT = sourceKey(['tools', 'Browser', 'Snapshot'])

describe('digestChat', () => {
  it('splits a turn’s counted tokens by source, all of them', () => {
    const items: ChatItem[] = [
      user('u1', 1000, 'Schau dir die Seite an'),
      tool('t1', 2000, { output: 'x'.repeat(36_000), input: { url: 'http://localhost' } }),
      answer('a1', 3000, 'Fertig.'.repeat(10)),
      turn('turn1', 4000, { inputTokens: 50_000, outputTokens: 500, cacheReadTokens: 30_000, cacheWriteTokens: 5000, model: 'opus' }),
    ]
    const [record] = digestChat(items, chat).records
    expect(record).toMatchObject({ provider: 'claude', accountId: 'acc', model: 'opus', input: 50_000, output: 500, cacheRead: 30_000, prompts: 1, toolCalls: 1, start: 1000, ts: 4000 })
    expect(sum(record!.sources)).toBeCloseTo(50_500, -1)
    // The snapshot's 10,000 tokens were read once (by the request after it); the rest is the base.
    expect(record!.sources[SNAPSHOT]).toBeGreaterThan(9000)
    expect(record!.sources[sourceKey(['system', 'Systemprompt, Werkzeuge & Memories'])]).toBeGreaterThan(30_000)
  })

  it('counts a large result again in every turn while it stays in the context', () => {
    const items: ChatItem[] = [
      user('u1', 1000, 'eins'),
      tool('t1', 2000, { output: 'x'.repeat(36_000) }),
      answer('a1', 3000, 'ok'),
      turn('turn1', 4000, { inputTokens: 40_000, outputTokens: 100 }),
      user('u2', 5000, 'zwei'),
      answer('a2', 6000, 'ok'),
      turn('turn2', 7000, { inputTokens: 40_000, outputTokens: 100 }),
    ]
    const [, second] = digestChat(items, chat).records
    expect(second!.sources[SNAPSHOT]).toBeGreaterThan(9000)
    expect(second!.toolCalls).toBe(0)
  })

  it('forgets what a compaction replaced', () => {
    const items: ChatItem[] = [
      user('u1', 1000, 'eins'),
      tool('t1', 2000, { output: 'x'.repeat(36_000) }),
      turn('turn1', 4000, { inputTokens: 40_000, outputTokens: 100 }),
      { ...base, kind: 'notice', id: 'n', ts: 4500, level: 'info', text: 'zusammengefasst', compaction: { before: 40_000, after: 2000 } },
      user('u2', 5000, 'zwei'),
      answer('a2', 6000, 'ok'),
      turn('turn2', 7000, { inputTokens: 20_000, outputTokens: 100 }),
    ]
    const [, second] = digestChat(items, chat).records
    expect(second!.sources[SNAPSHOT]).toBeUndefined()
    expect(second!.compactions).toBe(1)
    expect(second!.sources[sourceKey(['messages', 'Zusammenfassungen'])]).toBeGreaterThan(1500)
  })

  it('splits the base as Claude Code counted its parts', () => {
    const items: ChatItem[] = [
      user('u1', 1000, 'hallo'),
      answer('a1', 2000, 'hi'),
      turn('turn1', 3000, {
        inputTokens: 20_000,
        outputTokens: 10,
        context: { used: 20_000, window: 200_000, parts: { system_prompt: 3000, system_tools: 12_000, memory_files: 5000, messages: 10 }, memoryFiles: [{ name: 'C:/work/CLAUDE.md', tokens: 5000 }] },
      }),
    ]
    const [record] = digestChat(items, chat).records
    expect(record!.sources[sourceKey(['tools', 'Werkzeugdefinitionen', 'System'])]).toBeGreaterThan(11_000)
    expect(record!.sources[sourceKey(['memories', 'C:/work/CLAUDE.md'])]).toBeGreaterThan(4500)
  })

  it('estimates a turn the CLI counted nothing for, and marks it', () => {
    const [record] = digestChat([user('u1', 1000, 'hallo'), answer('a1', 2000, 'hi there'), turn('turn1', 3000)], chat).records
    expect(record!.estimated).toBe(true)
    expect(record!.input).toBeGreaterThan(0)
  })

  it('counts the time waiting for the user', () => {
    const items: ChatItem[] = [
      user('u1', 1000, 'mach'),
      { ...base, kind: 'interaction', id: 'q', ts: 2000, state: 'answered', endedAt: 4000, request: { type: 'plan', plan: 'x' } },
      answer('a1', 5000, 'ok'),
      turn('turn1', 6000, { inputTokens: 100, outputTokens: 10 }),
    ]
    const [record] = digestChat(items, chat).records
    expect(record!.waitMs).toBe(2000)
    expect(record!.waitEstimated).toBeUndefined()
  })

  it('collects the single calls behind a source, over every turn they were read in', () => {
    const items: ChatItem[] = [
      user('u1', 1000, 'eins'),
      tool('t1', 2000, { output: 'x'.repeat(3600) }),
      tool('t2', 2500, { output: 'x'.repeat(36_000) }),
      answer('a1', 3000, 'ok'),
      turn('turn1', 4000, { inputTokens: 40_000, outputTokens: 100 }),
      user('u2', 5000, 'zwei'),
      answer('a2', 6000, 'ok'),
      turn('turn2', 7000, { inputTokens: 40_000, outputTokens: 100 }),
    ]
    const { items: found } = digestChat(items, chat, { prefix: sourceKey(['tools', 'Browser']), from: 0, to: 10_000 })
    expect(found!.map((i) => i.itemId)).toEqual(['t2', 't1'])
    expect(found![0]).toMatchObject({ promptId: 'u1', path: ['tools', 'Browser', 'Snapshot'] })
    expect(found![0]!.tokens).toBeGreaterThan(found![1]!.tokens * 5)
  })
})

describe('contextOfChat', () => {
  it('keeps the counted parts and splits the conversation by its items', () => {
    const items: ChatItem[] = [user('u1', 1000, 'hallo'), tool('t1', 2000, { tool: 'read', name: 'Read', detail: 'C:\\work\\src\\a.ts', output: 'x'.repeat(3600) }), turn('turn1', 3000)]
    const context = contextOfChat(items, chat, { used: 30_000, window: 200_000, source: 'turn', at: 3000, context: { used: 30_000, window: 200_000, parts: { system_prompt: 4000, messages: 2000 } } }, 'claude')
    const files = context.nodes.find((n) => n.id === 'files')!
    expect(files.basis).toBe('estimated')
    expect(files.children![0]!.label).toBe('Gelesen')
    const system = context.nodes.find((n) => n.id === 'system')!
    expect(system).toMatchObject({ tokens: 4000, basis: 'measured' })
    const conversation = context.nodes.filter((n) => n.id !== 'system').reduce((a, n) => a + n.tokens, 0)
    expect(conversation).toBeGreaterThan(1900)
    expect(conversation).toBeLessThan(2100)
  })

  it('puts what the items don’t explain into the base where only the total is known', () => {
    const items: ChatItem[] = [user('u1', 1000, 'hallo'), turn('turn1', 3000)]
    const context = contextOfChat(items, chat, { used: 10_000, window: 100_000, source: 'estimate', at: 3000 }, 'codex')
    expect(context.nodes[0]).toMatchObject({ id: 'system', basis: 'estimated' })
    expect(context.nodes.reduce((a, n) => a + n.tokens, 0)).toBe(10_000)
  })
})
