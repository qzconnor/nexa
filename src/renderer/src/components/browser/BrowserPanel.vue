<script setup lang="ts">
import { LoaderCircleIcon, Maximize2Icon, Minimize2Icon, PanelRightCloseIcon, PlusIcon, SparklesIcon, XIcon } from '@lucide/vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { BLANK_PAGE, type BrowserTabInfo } from '@shared/browser'
import { PROVIDERS } from '@shared/providers'
import { separatorValue } from '@/lib/separator-keys'
import { cn } from '@/lib/utils'
import { MIN_PANEL_WIDTH, useBrowsersStore } from '@/stores/browsers'
import { useSessionsStore } from '@/stores/sessions'
import BrowserFavicon from './BrowserFavicon.vue'

/**
 * The chat's browser, right of the chat: its tabs, and the room for the page that is shown. The page
 * itself lies in BrowserLayer over this room (a `<webview>` can't move with the chat without loading
 * anew); the panel tells the layer where the room is. Open or closed per chat, its width for all;
 * its left edge drags it wider or narrower. Large it is a dialog over the window, to use the page (a
 * login, say) with room; Esc, a click beside it or its button ends that. No dialog of reka's: that one
 * would take the page, which stays in BrowserLayer, for something outside and keep the focus from it.
 */
const props = defineProps<{
  sessionId: string
  /** As wide as it shows, and the most it may be dragged to: the chat and the terminal take room too (lib/panel-fit). */
  width: number
  max: number
  /** Below the terminal in one column. */
  stacked?: boolean
}>()
const emit = defineEmits<{ resizeStart: [] }>()

const browsers = useBrowsersStore()
const sessions = useSessionsStore()

const DEFAULT_WIDTH = 560

const large = computed(() => browsers.large === props.sessionId)
/** Only with a tab: the browser has nothing to show without one, and isn't opened empty. */
const open = computed(() => (browsers.isOpen(props.sessionId) || large.value) && browsers.tabsOf(props.sessionId).length > 0)
const agent = computed(() => PROVIDERS[sessions.metas.find((m) => m.id === props.sessionId)?.provider ?? 'claude'].short)
const tabs = computed(() => browsers.tabsOf(props.sessionId))
const shown = computed(() => browsers.shownOf(props.sessionId))

const panel = ref<HTMLElement | null>(null)
const room = ref<HTMLElement | null>(null)
const strip = ref<HTMLElement | null>(null)

/** An agent acts in the tab right now, or did a moment ago. */
const agentIn = (id: string) => browsers.controls.get(id)?.active === true || browsers.controls.get(id)?.busy === true
const agentBusyIn = (id: string) => browsers.controls.get(id)?.busy === true
const loading = (id: string) => browsers.get(id)?.state.loading === true

function tooltipOf(tab: BrowserTabInfo): string {
  return tab.url && tab.url !== BLANK_PAGE ? `${tab.title}\n${tab.url}` : tab.title
}

// ── Where the page goes ──

function layer(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="browser-layer"]')
}

/** The chat whose room this panel reported last: the panel stays when the chat switches. */
let reported: string | null = null

/** Tells the layer where this chat's page goes, relative to it; nowhere while the panel is closed. */
function measure() {
  const el = room.value
  const over = layer()
  if (!open.value || !el || !over) {
    const slot = browsers.slot
    if (slot && (slot.sessionId === props.sessionId || slot.sessionId === reported)) browsers.setSlot(null)
    reported = null
    return
  }
  reported = props.sessionId
  const a = el.getBoundingClientRect()
  const b = over.getBoundingClientRect()
  browsers.setSlot({
    sessionId: props.sessionId,
    left: Math.round(a.left - b.left),
    top: Math.round(a.top - b.top),
    width: Math.round(a.width),
    height: Math.round(a.height),
  })
}

useResizeObserver(room, measure)
let layerObserver: ResizeObserver | null = null
onMounted(() => {
  const over = layer()
  if (over) {
    layerObserver = new ResizeObserver(measure)
    layerObserver.observe(over)
  }
  measure()
})
onBeforeUnmount(() => {
  layerObserver?.disconnect()
  endResize?.()
  const slot = browsers.slot
  if (slot && (slot.sessionId === props.sessionId || slot.sessionId === reported)) browsers.setSlot(null)
})
watch([open, large, () => props.sessionId, () => props.width, () => props.stacked], () => void nextTick(measure), { flush: 'post' })

// Esc closes the dialog while the window has the keyboard (in the page, the page gets its keys).
useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || !large.value || event.defaultPrevented) return
  event.preventDefault()
  browsers.closeLarge()
})

function hide(): void {
  if (large.value) browsers.closeLarge()
  else browsers.setOpen(props.sessionId, false)
}

// ── Width ──

const resizing = ref(false)
let endResize: (() => void) | null = null

const maxWidth = () => Math.max(MIN_PANEL_WIDTH, props.max)

/** The panel's edge moved with the keyboard, 16 px a step; it grows to the left. */
function onResizeKey(event: KeyboardEvent) {
  const width = separatorValue(event, true, {
    value: props.width,
    min: MIN_PANEL_WIDTH,
    max: maxWidth(),
    step: 16,
    initial: DEFAULT_WIDTH,
    reversed: true,
  })
  if (width === null) return
  event.preventDefault()
  emit('resizeStart')
  browsers.setWidth(width)
  browsers.saveWidth()
}

function onResizeStart(event: PointerEvent) {
  if (event.button !== 0 || !panel.value) return
  event.preventDefault()
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  const right = panel.value.getBoundingClientRect().right
  const max = maxWidth()
  emit('resizeStart')
  resizing.value = true
  // The pages would take the pointer as it passes over them (main.css).
  document.documentElement.dataset.resizing = 'col'
  const move = (e: PointerEvent) => browsers.setWidth(Math.min(right - e.clientX, max))
  const end = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', end)
    handle.removeEventListener('pointercancel', end)
    resizing.value = false
    delete document.documentElement.dataset.resizing
    browsers.saveWidth()
    endResize = null
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', end)
  handle.addEventListener('pointercancel', end)
  endResize = end
}

function resetWidth() {
  browsers.setWidth(Math.min(DEFAULT_WIDTH, maxWidth()))
  browsers.saveWidth()
}

// ── Tabs ──

function onTabMouseDown(event: MouseEvent, tab: BrowserTabInfo) {
  // Middle click closes like in browsers.
  if (event.button !== 1) return
  event.preventDefault()
  browsers.closeTab(tab.id)
}

// A vertical mouse wheel scrolls the tabs sideways; the shown one stays in view.
useEventListener(
  strip,
  'wheel',
  (event: WheelEvent) => {
    if (!strip.value || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
    strip.value.scrollLeft += event.deltaY
    event.preventDefault()
  },
  { passive: false },
)
watch(
  shown,
  (id) => {
    if (!id) return
    void nextTick(() => strip.value?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  },
  { immediate: true },
)

const iconButton =
  'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50'
</script>

<template>
  <!-- As the other dialogs: the title bar stays sharp. -->
  <div
    v-if="open && large"
    aria-hidden="true"
    class="fixed inset-0 top-(--titlebar-height) z-50 bg-black/40 animate-in fade-in-0 duration-100 supports-backdrop-filter:backdrop-blur-xs"
    @click="browsers.closeLarge()"
  />
  <aside
    v-if="open"
    ref="panel"
    data-slot="browser-panel"
    aria-label="Browser"
    :role="large ? 'dialog' : undefined"
    :aria-modal="large || undefined"
    :class="
      cn(
        'flex flex-col',
        large
          ? 'fixed inset-x-[4vw] top-[calc(var(--titlebar-height)+3vh)] bottom-[3vh] z-50 mx-auto max-w-[1800px] rounded-xl bg-(--surface-solid) shadow-2xl ring-1 ring-foreground/10'
          : stacked ? 'relative min-h-0 flex-1 border-t' : 'relative h-full shrink-0 border-l',
      )
    "
    :style="large || stacked ? undefined : { width: `${width}px` }"
  >
    <!-- The panel's left edge: a line to drag its width by. -->
    <div
      v-if="!large"
      role="separator"
      aria-orientation="vertical"
      aria-label="Breite des Browsers ändern"
      tabindex="0"
      :aria-valuenow="Math.round(width)"
      :aria-valuemin="MIN_PANEL_WIDTH"
      class="group/handle absolute inset-y-0 -left-[5px] z-20 w-[9px] cursor-col-resize outline-none"
      @pointerdown="onResizeStart"
      @dblclick="resetWidth"
      @keydown="onResizeKey"
    >
      <div
        :class="
          cn(
            'absolute inset-y-0 left-[4px] w-px transition-colors group-hover/handle:bg-primary/60 group-focus-visible/handle:bg-primary',
            resizing && 'bg-primary/60',
          )
        "
      />
    </div>

    <!-- The tabs of the chat's browser, level with the chat's header. -->
    <div class="flex h-11 shrink-0 items-center gap-1 border-b pr-1.5 pl-2">
      <div ref="strip" role="tablist" aria-label="Tabs des Browsers" class="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        <div
          v-for="tab in tabs"
          :key="tab.id"
          role="tab"
          :data-tab-id="tab.id"
          :aria-selected="tab.id === shown"
          :tabindex="tab.id === shown ? 0 : -1"
          v-tooltip.bottom="tooltipOf(tab)"
          :class="
            cn(
              'group/tab flex h-7 max-w-52 min-w-24 shrink-0 cursor-pointer items-center gap-1.5 rounded-md pr-[3px] pl-2 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              tab.id === shown ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )
          "
          @click="browsers.showTab(sessionId, tab.id)"
          @keydown.enter.prevent="browsers.showTab(sessionId, tab.id)"
          @mousedown="onTabMouseDown($event, tab)"
        >
          <span class="flex size-3.5 shrink-0 items-center justify-center">
            <LoaderCircleIcon v-if="loading(tab.id)" role="status" aria-label="Seite lädt" class="size-3.5 animate-spin" />
            <BrowserFavicon v-else :tab-id="tab.id" class="size-3.5" />
          </span>
          <span class="min-w-0 flex-1 truncate">{{ tab.title }}</span>
          <SparklesIcon
            v-if="agentIn(tab.id)"
            :aria-label="`${agent} arbeitet hier`"
            :class="cn('size-3 shrink-0 text-primary', agentBusyIn(tab.id) && 'animate-pulse')"
          />
          <button
            type="button"
            aria-label="Tab schließen"
            v-tooltip="'Tab schließen (Strg+W)'"
            :class="
              cn(
                'flex size-5 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground opacity-0 transition-opacity group-hover/tab:opacity-100 hover:bg-foreground/10 hover:text-foreground',
                tab.id === shown && 'opacity-100',
              )
            "
            @click.stop="browsers.closeTab(tab.id)"
          >
            <XIcon class="size-3" />
          </button>
        </div>
      </div>
      <button type="button" aria-label="Neuer Tab" v-tooltip.bottom="'Neuer Tab (Strg+T)'" :class="iconButton" @click="browsers.openTab(sessionId)">
        <PlusIcon class="size-4" />
      </button>
      <div class="min-w-2 flex-1" />
      <button
        type="button"
        :aria-label="large ? 'Neben dem Chat zeigen' : 'Groß öffnen'"
        v-tooltip.bottom="large ? 'Neben dem Chat zeigen' : 'Groß öffnen'"
        :class="iconButton"
        @click="large ? browsers.openInPanel(sessionId, null) : browsers.openLarge(sessionId, null)"
      >
        <Minimize2Icon v-if="large" class="size-4" />
        <Maximize2Icon v-else class="size-4" />
      </button>
      <button
        type="button"
        :aria-label="large ? 'Schließen' : 'Browser ausblenden'"
        v-tooltip.bottom="large ? 'Schließen (Esc)' : 'Browser ausblenden'"
        :class="iconButton"
        @click="hide"
      >
        <XIcon v-if="large" class="size-4" />
        <PanelRightCloseIcon v-else class="size-4" />
      </button>
    </div>

    <!-- The room for the page (BrowserLayer draws it here). -->
    <div ref="room" class="relative min-h-0 flex-1" />
  </aside>
</template>
