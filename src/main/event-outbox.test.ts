import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionEvent } from '@shared/chat'
import { DELTA_MS, EventOutbox } from './event-outbox'

const delta = (itemId: string, text: string, sessionId = 's', field: 'text' | 'output' = 'text'): SessionEvent => ({ type: 'delta', sessionId, itemId, field, text })
const runtime = (sessionId = 's'): SessionEvent => ({ type: 'runtime', sessionId, runtime: { status: 'running', connected: true } })

describe('EventOutbox', () => {
  let sent: SessionEvent[]
  let outbox: EventOutbox
  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
    outbox = new EventOutbox((event) => sent.push(event))
  })
  afterEach(() => vi.useRealTimers())

  it('sends the text of a frame as one piece per item', () => {
    for (const event of [delta('a', 'Hal'), delta('b', 'x', 't'), delta('a', 'lo'), delta('a', '1', 's', 'output')]) outbox.push(event)
    expect(sent).toEqual([])
    vi.advanceTimersByTime(DELTA_MS)
    expect(sent).toEqual([delta('a', 'Hallo'), delta('b', 'x', 't'), delta('a', '1', 's', 'output')])
    vi.advanceTimersByTime(1000)
    expect(sent).toHaveLength(3)
  })

  it('does not wait longer because more text comes', () => {
    outbox.push(delta('a', '1'))
    vi.advanceTimersByTime(DELTA_MS - 1)
    outbox.push(delta('a', '2'))
    vi.advanceTimersByTime(1)
    expect(sent).toEqual([delta('a', '12')])
  })

  it('sends everything else at once, after the text before it', () => {
    outbox.push(delta('a', 'vor'))
    outbox.push(runtime())
    outbox.push(delta('a', 'nach'))
    expect(sent).toEqual([delta('a', 'vor'), runtime()])
    outbox.flush()
    expect(sent.at(-1)).toEqual(delta('a', 'nach'))
  })
})
