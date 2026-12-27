import { appendFile, mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChatItem } from '@shared/chat'
import { writeTextAtomic } from '../lib/json-file'
import { eachJsonLine } from '../lib/json-lines'
import { migrateItem } from './provider-migration'

/**
 * The chat of every session as JSON lines (`sessions/<id>.jsonl`): each line a state of an item, the
 * last line of an id wins and the first one fixes its place. Streaming text is written when its
 * item is finished. Rewritten without the older states when a file has many more lines than items.
 */
export class TranscriptStore {
  private readonly dir: string
  private readonly queues = new Map<string, Promise<void>>()
  /** Counts the writes asked for, of all chats. */
  private writes = 0

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'sessions')
  }

  private file(sessionId: string): string {
    return join(this.dir, `${sessionId}.jsonl`)
  }

  /** `compact`: a file with many old states is rewritten without them; only for the one that owns the chat. */
  async load(sessionId: string, { compact = true } = {}): Promise<ChatItem[]> {
    const items = new Map<string, ChatItem>()
    const writes = this.writes
    let lines: number
    try {
      lines = await eachJsonLine(this.file(sessionId), (value) => {
        const item = value as ChatItem | null
        if (!item || typeof item.id !== 'string') return
        try {
          items.set(item.id, migrateItem(item))
        } catch (error) {
          // One broken item costs itself, not the whole chat.
          console.warn('[transcript] item skipped', error)
        }
      })
    } catch {
      return []
    }
    const result = [...items.values()].map((item) => settle(item))
    // Something written while the file was read may not be in `result`: the next load compacts it.
    if (compact && lines > result.length * 3 + 20 && writes === this.writes && !this.queues.has(sessionId)) void this.rewrite(sessionId, result)
    return result
  }

  append(sessionId: string, item: ChatItem): void {
    this.enqueue(sessionId, async () => {
      await mkdir(this.dir, { recursive: true })
      await appendFile(this.file(sessionId), `${JSON.stringify(item)}\n`, 'utf8')
    })
  }

  /** Replaces the whole chat; a crash meanwhile keeps the old file instead of half the new one. */
  rewrite(sessionId: string, items: ChatItem[]): Promise<void> {
    return this.enqueue(sessionId, () => writeTextAtomic(this.file(sessionId), items.map((i) => JSON.stringify(i)).join('\n') + (items.length ? '\n' : '')))
  }

  /** The chat's file on disk, 0 without one. */
  async size(sessionId: string): Promise<number> {
    return stat(this.file(sessionId)).then(
      (s) => s.size,
      () => 0,
    )
  }

  remove(sessionId: string): Promise<void> {
    return this.enqueue(sessionId, () => rm(this.file(sessionId), { force: true }))
  }

  /** Resolves once every write queued so far is done: the app quits, nothing may get lost. */
  async flush(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.catch(() => undefined)))
  }

  private enqueue(sessionId: string, task: () => Promise<void>): Promise<void> {
    this.writes++
    const next = (this.queues.get(sessionId) ?? Promise.resolve()).catch(() => undefined).then(task)
    this.queues.set(sessionId, next)
    void next.catch((error) => console.error('[transcript] write failed', error)).finally(() => {
      if (this.queues.get(sessionId) === next) this.queues.delete(sessionId)
    })
    return next
  }
}

/** An item saved while it ran, after the app ended in between: shown as stopped. */
function settle(item: ChatItem): ChatItem {
  switch (item.kind) {
    case 'assistant':
    case 'thinking':
      return item.streaming ? { ...item, streaming: false } : item
    case 'tool': {
      const settled = item.status === 'running' || item.status === 'pending' ? { ...item, status: 'denied' as const } : item
      // Its shell ended with the CLI's process.
      return settled.shell?.status === 'running' ? { ...settled, shell: { ...settled.shell, status: 'stopped' } } : settled
    }
    case 'agent':
      return item.status === 'running' ? { ...item, status: 'stopped' } : item
    case 'interaction':
      return item.state === 'pending' ? { ...item, state: 'cancelled' } : item
    default:
      return item
  }
}
