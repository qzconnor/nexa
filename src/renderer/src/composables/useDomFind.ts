import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { findSpans, locator } from '@/lib/search'

/** The names the style sheet colors (`::highlight(find-match)` and `find-current` in main.css). */
const MATCH = 'find-match'
const CURRENT = 'find-current'
/** What isn't text of the chat: controls marked so, and what is hidden from reading. */
const SKIPPED = '[data-find-skip], [aria-hidden=true], style, script'

/**
 * Find in a part of the window (Ctrl+F), as a browser does: every place the text occurs in the
 * `blocks` under `root` is marked, the current one stronger, and `step` goes from one to the next and
 * scrolls it into view. Each block (a message, a tool call) is searched as one text, across the
 * elements inside it, so a word split by formatting is found too. Marked through the CSS Custom
 * Highlight API: the DOM stays as Vue rendered it. Marked again whenever it changes (an answer that
 * streams, a call opened, older messages shown).
 *
 * The matches are static ranges: the browser moves live ones along with every node that comes or goes,
 * so a thousand of them held up each change of the chat for seconds.
 */
export function useDomFind(root: () => HTMLElement | null | undefined, blocks: string) {
  const query = ref('')
  const ranges = shallowRef<StaticRange[]>([])
  /** 1-based; 0 without a current match. */
  const active = ref(0)

  /** The one live range, to measure a match with. */
  const probe = document.createRange()
  function measure(range: StaticRange): Range {
    // Its text may have become shorter since; the matches come anew with the next frame.
    const inside = (node: Node, offset: number): number => Math.min(offset, node.nodeValue?.length ?? 0)
    probe.setStart(range.startContainer, inside(range.startContainer, range.startOffset))
    probe.setEnd(range.endContainer, inside(range.endContainer, range.endOffset))
    return probe
  }

  /**
   * Blocks out of view aren't laid out (`.message-blocks`), and measuring matches in them would lay each
   * out by itself, over and over: while there is a search all of them are. What the user was looking at
   * stays in view as those above get their real heights.
   */
  let laidOut: HTMLElement | null = null
  function layOut(el: HTMLElement | null): void {
    if (el === laidOut) return
    // Closing the search takes `root` away first.
    const content = el ?? laidOut
    const box = viewport(content)
    const top = box?.getBoundingClientRect().top ?? 0
    const seen = box && [...(content?.querySelectorAll<HTMLElement>(blocks) ?? [])].find((part) => part.getBoundingClientRect().bottom > top)
    const before = seen?.getBoundingClientRect().top ?? 0
    laidOut?.removeAttribute('data-finding')
    el?.setAttribute('data-finding', '')
    laidOut = el
    if (box && seen) box.scrollTop += seen.getBoundingClientRect().top - before
  }

  function collect(): StaticRange[] {
    const el = root()
    if (!el || !query.value) return []
    layOut(el)
    const found: StaticRange[] = []
    for (const part of el.querySelectorAll<HTMLElement>(blocks)) {
      // A thread kept in the background (`v-show`) isn't read.
      if (!part.checkVisibility()) continue
      const nodes: Text[] = []
      const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => (node.parentElement?.closest(SKIPPED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      })
      for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
      const text = nodes.map((node) => node.data).join('')
      const at = locator(nodes)
      for (const [start, end] of findSpans(text, query.value)) {
        const from = at(start, false)
        const to = at(end, true)
        const range = new StaticRange({ startContainer: from.node, startOffset: from.offset, endContainer: to.node, endOffset: to.offset })
        // Text that takes no room (a part folded away) can't be shown.
        if (measure(range).getClientRects().length) found.push(range)
      }
    }
    return found
  }

  function paint() {
    const all = ranges.value
    if (all.length === 0) {
      CSS.highlights.delete(MATCH)
      CSS.highlights.delete(CURRENT)
      return
    }
    const current = all[active.value - 1]
    CSS.highlights.set(MATCH, new Highlight(...all.filter((r) => r !== current)))
    if (current) CSS.highlights.set(CURRENT, new Highlight(current))
    else CSS.highlights.delete(CURRENT)
  }

  /** The scrolling box around the content. */
  function viewport(content = root()): HTMLElement | null {
    let el = content?.parentElement ?? null
    while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement
    return el
  }

  /** Scrolls the current match into the upper third of the view, unless it is well inside it. */
  function reveal() {
    const range = ranges.value[active.value - 1]
    const box = viewport()
    if (!range || !box) return
    const rect = measure(range).getBoundingClientRect()
    const view = box.getBoundingClientRect()
    const margin = Math.min(64, view.height / 4)
    if (rect.top >= view.top + margin && rect.bottom <= view.bottom - margin) return
    box.scrollTop += rect.top - view.top - view.height / 3
  }

  /** The first match from the top of the view down, else the last one (the chat is read from its end). */
  function firstInView(): number {
    const total = ranges.value.length
    const box = viewport()
    if (total === 0 || !box) return total
    const top = box.getBoundingClientRect().top
    const index = ranges.value.findIndex((range) => measure(range).getBoundingClientRect().bottom >= top)
    return index === -1 ? total : index + 1
  }

  /** Searches anew for `text` (from the view on), or for the same text the next or previous match. */
  function search(text: string, forward = true, again = false) {
    if (again && text === query.value && ranges.value.length) return step(forward)
    query.value = text
    ranges.value = collect()
    active.value = firstInView()
    paint()
    reveal()
  }

  function step(forward: boolean) {
    const total = ranges.value.length
    if (total === 0) return
    active.value = forward ? (active.value % total) + 1 : ((active.value - 2 + total) % total) + 1
    paint()
    reveal()
  }

  function clear() {
    query.value = ''
    ranges.value = []
    active.value = 0
    paint()
    layOut(null)
    // Holds on to no part of a chat that is gone.
    probe.selectNodeContents(document)
    probe.collapse()
  }

  /** Before many blocks come in for a search: each part is laid out as it comes, not all at the search. */
  function prepare(): void {
    layOut(root() ?? null)
  }

  /** Whether `a` starts at `b` or after it; not when what `b` stood in is gone. */
  function startsFrom(a: StaticRange, b: StaticRange): boolean {
    if (a.startContainer === b.startContainer) return a.startOffset >= b.startOffset
    return b.startContainer.isConnected && !!(b.startContainer.compareDocumentPosition(a.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING)
  }

  // The content changes: the matches again, the current one kept by its place.
  let frame = 0
  const observer = new MutationObserver(() => {
    if (!query.value || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const before = ranges.value[active.value - 1]
      const next = collect()
      const at = before ? next.findIndex((r) => startsFrom(r, before)) : -1
      ranges.value = next
      active.value = next.length === 0 ? 0 : at === -1 ? Math.min(active.value, next.length) || 1 : at + 1
      paint()
    })
  })
  watch(
    root,
    (el, _old, onCleanup) => {
      if (!el) return
      // Attributes too: a thread shown or hidden with `v-show`, a part folded open, change only those.
      observer.observe(el, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'open', 'hidden', 'data-state'],
      })
      onCleanup(() => observer.disconnect())
    },
    { immediate: true, flush: 'post' },
  )
  onBeforeUnmount(() => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    layOut(null)
    CSS.highlights.delete(MATCH)
    CSS.highlights.delete(CURRENT)
  })

  /** For the find bar: which match is the current one, of how many; null before a search. */
  const matches = computed(() => (query.value ? { active: active.value, total: ranges.value.length } : null))

  return { query, matches, search, step, clear, prepare }
}
