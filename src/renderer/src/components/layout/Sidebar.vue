<script setup lang="ts">
import { SettingsIcon, SquarePenIcon, TagIcon, XIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { allTags, hasTag } from '@shared/session-tags'
import SegmentedControl from '@/components/common/SegmentedControl.vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useClock } from '@/composables/useClock'
import { useListKeys } from '@/composables/useListKeys'
import { useSidebarNav } from '@/composables/useSidebarNav'
import { liveCount } from '@/lib/chat-state'
import { separatorValue } from '@/lib/separator-keys'
import { chatKey } from '@/lib/session-tree'
import { clampSidebarWidth, maxSidebarWidth, MIN_SIDEBAR_WIDTH } from '@/lib/sidebar-width'
import { useShortcutKeys } from '@/lib/shortcut-keys'
import { cn } from '@/lib/utils'
import { useDevicesStore } from '@/stores/devices'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore, type SidebarFilter } from '@/stores/ui'
import { useUpdatesStore } from '@/stores/updates'
import ChatPreview from './ChatPreview.vue'
import DeviceScope from './DeviceScope.vue'
import SidebarArchive from './SidebarArchive.vue'
import SidebarDevice from './SidebarDevice.vue'
import SidebarPinned from './SidebarPinned.vue'
import SidebarRecent from './SidebarRecent.vue'
import SidebarTree from './SidebarTree.vue'

/**
 * A new chat, the inbox, the artifacts and scheduled tasks, the pinned chats of all devices
 * (SidebarPinned), and the projects with their chats (SidebarTree): this device's, and below them those
 * of every other device it controls (Remote Control), each the same; at the end the archive. A switch
 * above the list narrows it to the chats that run, or lists all by time instead (SidebarRecent). The right edge drags it wider or narrower; folded, it
 * is SidebarRail.
 */
const settings = useSettingsStore()
const ui = useUiStore()
const updates = useUpdatesStore()
const devices = useDevicesStore()

const { settingsHint, openSettings, newChat, onStartPage, pages } = useSidebarNav()
const { withKeys } = useShortcutKeys()
const now = useClock(60_000)

/** The pages as icons in one row, or each in a row with its name (Einstellungen › Darstellung › Seitenleiste). */
const compact = computed(() => settings.settings.appearance.compactNav)
watch(compact, (on) => ui.keepCompactNav(on), { immediate: true })

const FILTERS: { value: SidebarFilter; label: string }[] = [
  { value: 'all', label: 'Alle' },
  { value: 'live', label: 'Aktiv' },
  { value: 'recent', label: 'Zuletzt' },
]

/** This device and every other one whose chats are loaded below. */
const loadedDevices = computed(() => [null, ...devices.devices.filter((d) => d.state === 'ready').map((d) => d.id)])

/** By device, the chats in its projects: not archived, as the tree has them, with the tag picked beside the switch. */
const listed = computed(() => {
  const tag = ui.sidebarTag
  return loadedDevices.value.map((device) => {
    const projectIds = new Set(useProjectsStore(device).projects.map((p) => p.id))
    const chats = useSessionsStore(device).metas.filter((m) => !m.archived && projectIds.has(m.projectId) && (tag === null || hasTag(m.tags, tag)))
    return { device, ids: new Set(chats.map((m) => m.id)) }
  })
})
/** On the switch, what each side shows: all of them, and how many of them run. */
const counts = computed<Partial<Record<SidebarFilter, number>>>(() => ({
  all: listed.value.reduce((sum, { ids }) => sum + ids.size, 0),
  live: listed.value.reduce((sum, { device, ids }) => sum + liveCount(ids, useSessionsStore(device).runtimes), 0),
}))

/** The tags of the chats in the projects, of every device loaded here, to filter by one. */
const tags = computed(() => allTags(loadedDevices.value.flatMap((id) => useSessionsStore(id).metas.filter((m) => !m.archived))))
const pickTag = (value: unknown) => (ui.sidebarTag = typeof value === 'string' && value ? value : null)

const nav = ref<HTMLElement | null>(null)
// The arrows from row to row, open and close what has rows in it (useListKeys), across the devices.
useListKeys(nav)

/** How long a chat shown from the quick open flashes (its animation in main.css). */
const REVEAL_MS = 1600
/** What folds it away opens over a few frames, a project's folding saved first: no longer than this. */
const REVEAL_WAIT_MS = 1500
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

/** Its rows: in its project first, among the pinned on top too. */
function chatRows(key: string): { tree: HTMLElement[]; pinned: HTMLElement[] } {
  const rows = [...(nav.value?.querySelectorAll<HTMLElement>(`[data-chat-key="${CSS.escape(key)}"]`) ?? [])]
  const pinned = rows.filter((row) => row.closest('[data-pinned]'))
  return { tree: rows.filter((row) => !pinned.includes(row)), pinned }
}

const flashing = new WeakMap<HTMLElement, number>()

/** Marks it for a moment, anew if it still was. */
function flash(row: HTMLElement): void {
  window.clearTimeout(flashing.get(row))
  delete row.dataset.revealed
  // The animation starts again only after a layout without the mark.
  void row.offsetWidth
  row.dataset.revealed = ''
  flashing.set(
    row,
    window.setTimeout(() => delete row.dataset.revealed, REVEAL_MS),
  )
}

/**
 * A chat to show (ui.sidebarReveal, from the quick open): once what folded it away has opened, its row
 * in its project scrolls into view and flashes, with its row among the pinned. If its project doesn't
 * show it in time, the pinned row alone.
 */
async function reveal(request: NonNullable<typeof ui.sidebarReveal>): Promise<void> {
  const key = chatKey(request.device, request.id)
  const until = performance.now() + REVEAL_WAIT_MS
  let rows = chatRows(key)
  while (!rows.tree.length && performance.now() < until) {
    await new Promise(requestAnimationFrame)
    // Asked for another one meanwhile.
    if (ui.sidebarReveal !== request) return
    rows = chatRows(key)
  }
  ui.sidebarReveal = null
  const target = rows.tree[0] ?? rows.pinned[0]
  if (!target || !nav.value) return
  const box = target.getBoundingClientRect()
  const view = nav.value.getBoundingClientRect()
  if (box.top < view.top || box.bottom > view.bottom) target.scrollIntoView({ block: 'center', behavior: reducedMotion.matches ? 'auto' : 'smooth' })
  for (const row of [...rows.tree, ...rows.pinned]) flash(row)
}

watch(
  () => ui.sidebarReveal,
  (request) => {
    if (request) void reveal(request)
  },
)

// ── Width ──

const aside = ref<HTMLElement | null>(null)
const resizing = ref(false)
let endResize: (() => void) | null = null
/** As wide as it shows, for the handle to say; the default comes from the stylesheet (rem). */
const shownWidth = () => aside.value?.getBoundingClientRect().width ?? 0
const setWidth = (width: number) => (ui.sidebarWidth = clampSidebarWidth(width, window.innerWidth))

/** The edge moved with the keyboard, 16 px a step; Enter puts it back as a double click does. */
function onResizeKey(event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.preventDefault()
    ui.sidebarWidth = null
    return
  }
  const value = shownWidth()
  const width = separatorValue(event, true, { value, min: MIN_SIDEBAR_WIDTH, max: maxSidebarWidth(window.innerWidth), step: 16, initial: value })
  if (width === null) return
  event.preventDefault()
  setWidth(width)
}

function onResizeStart(event: PointerEvent): void {
  if (event.button !== 0 || !aside.value) return
  event.preventDefault()
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  const { left, right } = aside.value.getBoundingClientRect()
  // From where the line was gripped, so a click alone (the first of a double click) moves nothing.
  const grip = event.clientX - right
  resizing.value = true
  // The browser's pages would take the pointer as it passes over them (main.css).
  document.documentElement.dataset.resizing = 'col'
  const move = (e: PointerEvent) => setWidth(e.clientX - grip - left)
  const end = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', end)
    handle.removeEventListener('pointercancel', end)
    resizing.value = false
    delete document.documentElement.dataset.resizing
    endResize = null
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', end)
  handle.addEventListener('pointercancel', end)
  endResize = end
}
onBeforeUnmount(() => endResize?.())
</script>

<template>
  <aside ref="aside" aria-label="Seitenleiste" class="relative flex h-full w-(--sidebar-width) shrink-0 flex-col">
    <!-- The page's edge is the line to drag; the page itself lies above its right half without the z-index. -->
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Breite der Seitenleiste ändern"
      tabindex="0"
      :aria-valuenow="ui.sidebarWidth ?? undefined"
      :aria-valuemin="MIN_SIDEBAR_WIDTH"
      class="group/handle absolute inset-y-0 -right-[5px] z-20 w-[9px] cursor-col-resize outline-none"
      @pointerdown="onResizeStart"
      @dblclick="ui.sidebarWidth = null"
      @keydown="onResizeKey"
    >
      <div
        :class="
          cn(
            'absolute top-3 bottom-0 left-[4px] w-px transition-colors group-hover/handle:bg-primary/60 group-focus-visible/handle:bg-primary',
            resizing && 'bg-primary/60',
          )
        "
      />
    </div>
    <div :class="cn('flex flex-col p-2', compact ? 'gap-1.5' : 'gap-1')">
      <Button
        :variant="compact ? 'outline' : 'ghost'"
        :class="cn('justify-start gap-2 px-2.5', compact && 'bg-card/60', onStartPage && 'bg-sidebar-accent dark:bg-sidebar-accent')"
        :aria-current="onStartPage ? 'page' : undefined"
        v-tooltip.right="withKeys('Neuer Chat', 'newChat')"
        @click="newChat"
      >
        <SquarePenIcon />
        Neuer Chat
      </Button>
      <!-- The pages as icons in one row, named by their tooltips: the height goes to the chats. -->
      <div v-if="compact" class="grid grid-cols-4 gap-1">
        <Button
          v-for="page in pages"
          :key="page.view"
          variant="ghost"
          :class="cn('gap-1 px-0 text-muted-foreground', ui.view === page.view && 'bg-sidebar-accent text-foreground')"
          :aria-current="ui.view === page.view ? 'page' : undefined"
          :aria-label="page.label"
          v-tooltip.bottom="page.hint ? `${page.name}: ${page.hint}` : page.name"
          @click="ui.view = page.view"
        >
          <span class="relative">
            <component :is="page.icon" />
            <!-- A question waits: with the mark a waiting chat has in its row. -->
            <span v-if="page.waiting" class="pulse-ring absolute -top-0.5 -right-0.5 size-2 rounded-full bg-warning" />
          </span>
          <span v-if="page.count" class="text-2xs tabular-nums">{{ page.count }}</span>
        </Button>
      </div>
      <template v-else>
        <Button
          v-for="page in pages"
          :key="page.view"
          variant="ghost"
          :class="cn('justify-start gap-2 px-2.5', ui.view === page.view && 'bg-sidebar-accent')"
          :aria-current="ui.view === page.view ? 'page' : undefined"
          :aria-label="page.label"
          v-tooltip.right="page.hint"
          @click="ui.view = page.view"
        >
          <component :is="page.icon" />
          <span class="flex-1 text-left">{{ page.name }}</span>
          <span v-if="page.waiting" class="pulse-ring size-2 rounded-full bg-warning" />
          <span v-if="page.count" class="text-2xs text-muted-foreground tabular-nums">{{ page.count }}</span>
        </Button>
      </template>
    </div>

    <div class="px-2 pt-1 pb-1">
      <!-- Above the list instead of in it: always in sight, however far the chats are scrolled. -->
      <!-- A click keeps the focus where it was (the composer): held by the switch, the next key press
           would show its focus ring. Tab still reaches it, with the ring. -->
      <div class="flex items-center gap-1">
        <SegmentedControl
          v-model="ui.sidebarFilter"
          :options="FILTERS"
          block
          size="sm"
          class="min-w-0 flex-1"
          aria-label="Welche Chats die Seitenleiste zeigt"
          @mousedown.prevent
        >
          <template #option="{ option }">
            {{ option.label }}
            <span v-if="counts[option.value] !== undefined" class="text-2xs tabular-nums opacity-60">{{ counts[option.value] }}</span>
          </template>
        </SegmentedControl>
        <!-- Only once a chat has a tag: before, there is nothing to pick. -->
        <DropdownMenu v-if="tags.length || ui.sidebarTag">
          <DropdownMenuTrigger as-child>
            <Button
              variant="ghost"
              size="icon-xs"
              :class="cn('shrink-0 text-muted-foreground', ui.sidebarTag && 'bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary')"
              :aria-label="ui.sidebarTag ? `Nach Schlagwort gefiltert: ${ui.sidebarTag}` : 'Nach Schlagwort filtern'"
              v-tooltip="ui.sidebarTag ? `Nur „${ui.sidebarTag}“` : 'Nach Schlagwort filtern'"
              @mousedown.prevent
            >
              <TagIcon class="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="max-h-80 w-52 overflow-y-auto">
            <DropdownMenuLabel>Nach Schlagwort filtern</DropdownMenuLabel>
            <DropdownMenuRadioGroup :model-value="ui.sidebarTag ?? ''" @update:model-value="pickTag">
              <DropdownMenuRadioItem value="">Alle Chats</DropdownMenuRadioItem>
              <DropdownMenuSeparator />
              <DropdownMenuRadioItem v-for="tag in tags" :key="tag" :value="tag">
                <span class="truncate">{{ tag }}</span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <!-- The filter in sight, so a short tree doesn't look like chats went missing. -->
      <div v-if="ui.sidebarTag" class="mt-1 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <TagIcon class="size-3 shrink-0" />
        <span class="min-w-0 truncate">Nur „{{ ui.sidebarTag }}“</span>
        <button
          type="button"
          class="ml-auto flex size-5 shrink-0 items-center justify-center rounded-md hover:bg-sidebar-accent hover:text-foreground"
          aria-label="Filter aufheben"
          v-tooltip="'Filter aufheben'"
          @click="ui.sidebarTag = null"
        >
          <XIcon class="size-3" />
        </button>
      </div>
    </div>

    <!-- The scroll bar's gutter always: „Aktiv“ is often short enough to need none, and the rows would grow
         and shrink by its width with every change. The gutter is the right margin then.
         `relative`: absolutely placed elements in the rows (the sr-only states) belong to the list and
         scroll and clip with it, instead of hanging below the window. -->
    <nav ref="nav" class="relative min-h-0 flex-1 overflow-y-auto pb-2 pl-2 [scrollbar-gutter:stable]">
      <SidebarPinned :now="now" />
      <SidebarRecent v-if="ui.sidebarFilter === 'recent'" :now="now" />
      <template v-else>
        <SidebarTree :now="now" />
        <DeviceScope v-for="d in devices.devices" :key="d.id" :device="d.id">
          <SidebarDevice :device="d" :now="now" />
        </DeviceScope>
      </template>
      <SidebarArchive :now="now" />
    </nav>

    <div class="flex flex-col gap-0.5 p-2">
      <Button
        variant="ghost"
        :class="cn('justify-start gap-2 px-2.5', ui.settingsOpen && 'bg-sidebar-accent')"
        v-tooltip.right="settingsHint ?? withKeys('Einstellungen', 'settings')"
        @click="openSettings"
      >
        <SettingsIcon />
        <span class="flex-1 text-left">Einstellungen</span>
        <span v-if="updates.announced" class="relative mr-1 flex size-2" aria-hidden="true">
          <span class="absolute size-full animate-ping rounded-full bg-success opacity-75" />
          <span class="relative size-2 rounded-full bg-success" />
        </span>
        <span v-else-if="updates.unseen" class="mr-1 size-2 rounded-full bg-success" aria-hidden="true" />
      </Button>
    </div>
    <ChatPreview />
  </aside>
</template>
