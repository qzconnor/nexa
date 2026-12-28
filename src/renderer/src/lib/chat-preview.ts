import { shallowReactive } from 'vue'

/**
 * The card beside a chat in the sidebar while the mouse rests on it (ChatPreview.vue): one for all rows,
 * as the tooltip is (lib/tooltip.ts), so hundreds of rows need none of their own. `el` null: closed.
 */
export const chatPreview = shallowReactive<{ el: HTMLElement | null; device: string | null; id: string }>({ el: null, device: null, id: '' })

/** Longer than a tooltip's: the card is large, and the mouse crosses the rows on its way elsewhere. */
const DELAY_MS = 600
/** Right after one closed the next comes at once, to look through the chats. */
const SKIP_DELAY_MS = 200

let timer: number | undefined
let closedAt = 0

/** Closes the card and calls off one on its way. */
export function hideChatPreview(): void {
  window.clearTimeout(timer)
  timer = undefined
  if (!chatPreview.el) return
  chatPreview.el = null
  closedAt = Date.now()
}

/** The card of a chat, once the mouse has rested on its row `el`. */
export function previewChat(el: HTMLElement, device: string | null, id: string): void {
  const again = chatPreview.el !== null || Date.now() - closedAt < SKIP_DELAY_MS
  window.clearTimeout(timer)
  timer = window.setTimeout(
    () => {
      timer = undefined
      if (el.isConnected) Object.assign(chatPreview, { el, device, id })
    },
    again ? 0 : DELAY_MS,
  )
}
