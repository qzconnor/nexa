import { describe, expect, it } from 'vitest'
import type { SessionRuntime } from '@shared/chat'
import type { HelperLink } from '@shared/team'
import type { SessionMeta } from '@shared/types'
import { heldReports, helperNote, helpersOf, helperState } from './team'

const NOW = 1_000_000
const meta = (id: string, helper?: HelperLink, patch: Partial<SessionMeta> = {}) => ({ id, createdAt: 0, ...(helper ? { helper } : {}), ...patch }) as SessionMeta
const runtime = (patch: Partial<SessionRuntime> = {}) => ({ status: 'idle', ...patch }) as SessionRuntime

describe('helperState', () => {
  const of = 'boss'
  it('goes by what the chat does, then by how it ended', () => {
    expect(helperState(meta('h', { of }), runtime({ status: 'waiting' }))).toBe('waiting')
    expect(helperState(meta('h', { of, last: 'error' }), runtime({ status: 'running' }))).toBe('running')
    expect(helperState(meta('h', { of, last: 'error' }), runtime())).toBe('trouble')
    expect(helperState(meta('h', { of, last: 'done' }), runtime({ status: 'error' }))).toBe('trouble')
    expect(helperState(meta('h', { of, last: 'done' }), runtime())).toBe('done')
  })

  it('names what the group does not say', () => {
    expect(helperNote(meta('h', { of, last: 'limit' }), runtime())).toBe('Am Limit')
    expect(helperNote(meta('h', { of, last: 'error' }), runtime())).toBe('Fehlgeschlagen')
    expect(helperNote(meta('h', { of, last: 'stopped' }), runtime())).toBe('Angehalten')
    expect(helperNote(meta('h', { of, last: 'done' }), runtime())).toBeNull()
  })
})

describe('helpersOf', () => {
  it('gives those of the chat in the order they started, without archived ones', () => {
    const list = [meta('b', { of: 'boss' }, { createdAt: 2 }), meta('a', { of: 'boss' }, { createdAt: 1 }), meta('c', { of: 'boss' }, { archived: true }), meta('d', { of: 'x' }), meta('boss')]
    expect(helpersOf(list, 'boss').map((m) => m.id)).toEqual(['a', 'b'])
  })
})

describe('heldReports', () => {
  const held = (kind: 'done' | 'question', ts: number) => [meta('h', { of: 'boss', report: { kind, ts } as HelperLink['report'] })]
  it('counts what waits longer than Nexa gathers, while the coordinator does nothing', () => {
    expect(heldReports(held('done', NOW - 60_000), runtime(), () => runtime(), NOW)).toBe(1)
    expect(heldReports(held('done', NOW - 2_000), runtime(), () => runtime(), NOW)).toBe(0)
    expect(heldReports(held('done', NOW - 60_000), runtime({ status: 'running' }), () => runtime(), NOW)).toBe(0)
    expect(heldReports(held('done', NOW - 60_000), runtime(), () => runtime({ status: 'running' }), NOW)).toBe(0)
    expect(heldReports(held('question', NOW - 60_000), runtime(), () => runtime(), NOW)).toBe(0)
  })
})
