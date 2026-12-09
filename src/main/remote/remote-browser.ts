import type { BrowserActivity } from '@shared/browser'
import { BrowserEvent } from '@shared/browser-ipc'
import type { RemoteEvent } from '@shared/remote'

/**
 * The browser beside the chats for another device over Remote Control: which of its events the device
 * gets, and how they wait for its next bundle. Who drives which tab goes to every device (it is small,
 * and a chat opened later needs it); what an agent does in a page only for the chats it has open. The
 * pictures of the pages it asks for itself (`browser:next-frame`).
 */

/** The browser's events that go per tab: a newer one replaces the one waiting for the same tab (and line of its log). */
export const BROWSER_EVENTS: ReadonlySet<string> = new Set<string>([BrowserEvent.control, BrowserEvent.activity])

/** Longest detail of a line of a browser's log that goes to another device. */
const DETAIL_LIMIT = 2000

/** A line of a browser's log as it goes to another device: without its picture (the chat has the agent's screenshots), its detail cut. */
export function slimActivity(activity: BrowserActivity): BrowserActivity {
  const detail = activity.detail !== null && activity.detail.length > DETAIL_LIMIT ? `${activity.detail.slice(0, DETAIL_LIMIT)}\n… (gekürzt)` : activity.detail
  return { ...activity, image: null, detail }
}

/** Whether a browser event is the device's: a line of a log only for a tab of a chat it has open (`chats`). */
export function isBrowserEventFor(channel: string, args: readonly unknown[], chats: ReadonlySet<string>, chatOf: (tabId: string) => string | null): boolean {
  if (channel !== BrowserEvent.activity) return true
  const chat = typeof args[0] === 'string' ? chatOf(args[0]) : null
  return chat !== null && chats.has(chat)
}

/**
 * A browser event into a device's next bundle: a newer state of a tab's control, or of a line of its
 * log (an action that ended), takes the place of the waiting one, so the lines keep their order.
 */
export function queueBrowserEvent(queue: readonly RemoteEvent[], channel: string, args: unknown[]): RemoteEvent[] {
  const activity = channel === BrowserEvent.activity
  const event: RemoteEvent = { ch: channel, args: activity ? [args[0], slimActivity(args[1] as BrowserActivity)] : args }
  const index = queue.findIndex((e) => {
    if (e.ch !== channel || !('args' in e) || e.args[0] !== args[0]) return false
    return !activity || (e.args[1] as BrowserActivity).id === (args[1] as BrowserActivity).id
  })
  if (index === -1) return [...queue, event]
  const next = [...queue]
  next[index] = event
  return next
}
