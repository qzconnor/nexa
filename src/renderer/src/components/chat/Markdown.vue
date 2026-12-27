<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { handleMarkdownClick, loadFenceLanguages, useMarkdown, useMarkdownStream, type MarkdownChats } from '@/composables/useMarkdown'
import { useOpenFile } from '@/composables/useOpenFile'
import { sortOrder } from '@/lib/table-sort'
import { cn } from '@/lib/utils'

/**
 * Markdown of an answer (raw HTML off, so it is safe for v-html). Code blocks are highlighted once
 * their language is loaded; while the text streams a caret blinks at its end. With `chats` (a message
 * of the chat) the chats it names (`#Name`, an agent's `nexa-chat:ID` link) are marked, and a click on
 * one asks to open it (`chat`).
 */
const props = defineProps<{ text: string; streaming?: boolean; breaks?: boolean; class?: string; chats?: MarkdownChats }>()
const emit = defineEmits<{ chat: [id: string] }>()
const { render } = useMarkdown(props.breaks ?? false)
const openFile = useOpenFile()
const version = ref(0)

/** While the text streams it is rendered at most this often: faster than anyone reads. */
const STREAM_RENDER_MS = 80
const streamed = ref(props.text)
let renderedAt = 0
let timer: ReturnType<typeof setTimeout> | undefined
function catchUp(): void {
  clearTimeout(timer)
  timer = undefined
  renderedAt = performance.now()
  streamed.value = props.text
}
watch(
  () => props.text,
  () => {
    if (!props.streaming || timer) return
    const wait = STREAM_RENDER_MS - (performance.now() - renderedAt)
    if (wait <= 0) catchUp()
    else timer = setTimeout(catchUp, wait)
  },
)
watch(
  () => props.streaming,
  () => catchUp(),
)
onBeforeUnmount(() => clearTimeout(timer))

/** Made with the first streamed text: most messages come complete. */
let stream: ReturnType<typeof useMarkdownStream> | null = null
/** The whole HTML, or that of each block of a text that streams, or did while it was here. */
const html = computed<string | string[]>(() => {
  void version.value
  if (props.streaming) return (stream ??= useMarkdownStream(props.breaks ?? false)).update(streamed.value, props.chats)
  if (stream) return stream.blocks(props.text, props.chats)
  return render(props.text, props.chats ? { chats: props.chats } : undefined)
})

/**
 * The HTML goes into the page past Vue, which would replace all of it for each few words that come:
 * the blocks that stay the same stay, so the browser lays out only the end of a long answer, and a
 * selection further up survives. What the page starts with is Vue's (`first`, never changed after).
 */
const root = useTemplateRef<HTMLElement>('root')
const first = typeof html.value === 'string' ? html.value : ''
let shown: { html: string; nodes: ChildNode[] }[] = []
function show(next: string | string[]): void {
  const el = root.value
  if (!el) return
  if (typeof next === 'string') {
    shown = []
    el.innerHTML = next
    return
  }
  // Not in blocks so far (complete before, now it streams again).
  if (!shown.length) el.replaceChildren()
  let same = 0
  while (same < shown.length && same < next.length && shown[same]!.html === next[same]) same++
  for (const block of shown.splice(same)) for (const node of block.nodes) node.remove()
  for (const html of next.slice(same)) {
    const template = document.createElement('template')
    template.innerHTML = html
    const nodes = [...template.content.childNodes]
    el.append(...nodes)
    shown.push({ html, nodes })
  }
}
onMounted(() => {
  if (typeof html.value !== 'string') show(html.value)
})
watch(html, show, { flush: 'post' })

let loading = false
watch(
  () => props.text,
  async (text) => {
    if (loading || props.streaming) return
    loading = true
    try {
      if (await loadFenceLanguages(text)) version.value++
    } finally {
      loading = false
    }
  },
  { immediate: true },
)
watch(
  () => props.streaming,
  async (streaming) => {
    if (!streaming && (await loadFenceLanguages(props.text))) version.value++
  },
)

/** A copy button on every code block; a table's header cell sorts it. */
function onClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  const button = target?.closest<HTMLButtonElement>('button[data-copy]')
  if (button) {
    const code = button.parentElement?.querySelector('code')?.textContent ?? ''
    void navigator.clipboard.writeText(code)
    button.dataset.copied = ''
    setTimeout(() => delete button.dataset.copied, 1200)
    return
  }
  const header = target?.closest<HTMLTableCellElement>('.md-table th')
  if (header && !target?.closest('a')) {
    sortTable(header)
    return
  }
  const chat = target?.closest<HTMLElement>('[data-chat]')?.dataset.chat
  if (chat) {
    emit('chat', chat)
    return
  }
  handleMarkdownClick(event, openFile)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  const chat = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-chat]')?.dataset.chat
  if (chat) {
    event.preventDefault()
    emit('chat', chat)
    return
  }
  const header = (event.target as HTMLElement | null)?.closest<HTMLTableCellElement>('.md-table th')
  if (!header) return
  event.preventDefault()
  sortTable(header)
}

/**
 * Sorts a table's rows by the column of `header`: up, down, back to the order of the answer. Right in
 * the page, as the table is the answer's HTML; rendered anew (it still grows) it starts unsorted.
 */
function sortTable(header: HTMLTableCellElement): void {
  const body = header.closest('table')?.tBodies[0]
  const row = header.parentElement
  if (!body || !row) return
  const state = header.getAttribute('aria-sort')
  const next = state === 'ascending' ? 'descending' : state === 'descending' ? 'none' : 'ascending'
  for (const cell of row.children) cell.setAttribute('aria-sort', 'none')
  header.setAttribute('aria-sort', next)
  const rows = [...body.rows]
  rows.forEach((r, i) => (r.dataset.order ??= String(i)))
  const ordered =
    next === 'none'
      ? [...rows].sort((a, b) => Number(a.dataset.order) - Number(b.dataset.order))
      : sortOrder(
          rows.map((r) => r.cells[header.cellIndex]?.textContent ?? ''),
          next,
        ).map((i) => rows[i]!)
  body.append(...ordered)
}
</script>

<template>
  <div
    ref="root"
    :class="cn('markdown selectable syntax', props.streaming && 'streaming-caret', props.class)"
    @click="onClick"
    @keydown="onKeydown"
    v-html="first"
  />
</template>
