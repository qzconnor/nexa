import type { SessionEvent } from '@shared/chat'

/** A screen's frame: text that comes within it can't be seen one after the other anyway. */
export const DELTA_MS = 16

type Delta = Extract<SessionEvent, { type: 'delta' }>

/**
 * The chats' events on their way to the windows. A CLI streams its answer in pieces of a few
 * characters, several to a line of its output, and each was a message of its own to every window;
 * here the text of an item within a frame goes as one. Everything else goes at once, after the text
 * that waits, so the windows see the order things happened in: whoever sends a window anything that
 * tells about a chat calls `flush` first (`broadcast` and the answers to its calls do).
 */
export class EventOutbox {
  private readonly waiting = new Map<string, Delta>()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly send: (event: SessionEvent) => void) {}

  push(event: SessionEvent): void {
    if (event.type !== 'delta') {
      this.flush()
      this.send(event)
      return
    }
    const key = `${event.sessionId}\n${event.itemId}\n${event.field}`
    const before = this.waiting.get(key)
    this.waiting.set(key, before ? { ...before, text: before.text + event.text } : event)
    this.timer ??= setTimeout(() => this.flush(), DELTA_MS)
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.waiting.size) return
    const events = [...this.waiting.values()]
    this.waiting.clear()
    for (const event of events) this.send(event)
  }
}
