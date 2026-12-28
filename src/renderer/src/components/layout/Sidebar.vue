<script setup lang="ts">
import { CalendarClockIcon, ChartColumnIcon, InboxIcon, SettingsIcon, ShapesIcon, SquarePenIcon, TagIcon, XIcon } from '@lucide/vue'
import { computed, ref, watch, type Component } from 'vue'
import { allTags, hasTag } from '@shared/session-tags'
import { SHORTCUTS } from '@shared/shortcuts'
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
import { useChatActions } from '@/composables/useChatActions'
import { useClock } from '@/composables/useClock'
import { useListKeys } from '@/composables/useListKeys'
import { liveCount } from '@/lib/chat-state'
import { chatKey } from '@/lib/session-tree'
import { cn } from '@/lib/utils'
import { useShownDeviceStore } from '@/stores/device'
import { useDevicesStore } from '@/stores/devices'
import { useInboxStore } from '@/stores/inbox'
import { useProjectsStore } from '@/stores/projects'
import { useScheduledStore } from '@/stores/scheduled'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { PAGE_VIEWS, useUiStore, type SidebarFilter } from '@/stores/ui'
import { useUpdatesStore } from '@/stores/updates'
import DeviceScope from './DeviceScope.vue'
import SidebarDevice from './SidebarDevice.vue'
import SidebarPinned from './SidebarPinned.vue'
import SidebarTree from './SidebarTree.vue'

/**
 * A new chat, the inbox, the artifacts and scheduled tasks, the pinned chats of all devices
 * (SidebarPinned), and the projects with their chats (SidebarTree): this device's, and below them those
 * of every other device it controls (Remote Control), each the same. A switch between the two narrows
 * the projects to the chats that run.
 */
const sessions = useSessionsStore()
const settings = useSettingsStore()
const ui = useUiStore()
const updates = useUpdatesStore()
const scheduled = useScheduledStore()
const inbox = useInboxStore()
const devices = useDevicesStore()
const shown = useShownDeviceStore()
const chat = useChatActions()

/**
 * The updates are a section of the settings: an update the automatic check found pulses on their
 * button, release notes still unread after an update get a dot. Either way the button then opens the
 * updates. One the user looked for themselves gets neither (`foundByUser`): they know of it.
 */
const settingsHint = computed(() =>
  updates.hasUpdate
    ? `Version ${updates.state.next} ist verfügbar`
    : updates.unseen
      ? `Neu in Version ${updates.state.current}`
      : null,
)
const openSettings = () => ui.openSettings(updates.hasUpdate || updates.unseen ? 'updates' : undefined)
const now = useClock(60_000)

const newChat = () => chat.newChat()
/** The start page is where a new chat begins: its button shows it as the page on screen, as a chat's row does. */
const onStartPage = computed(
  () => !shown.device && !(ui.view === 'chat' && sessions.active) && !PAGE_VIEWS.includes(ui.view) && settings.settings.setup.done,
)

/** The pages as icons in one row, or each in a row with its name (Einstellungen › Darstellung › Seitenleiste). */
const compact = computed(() => settings.settings.appearance.compactNav)
watch(compact, (on) => ui.keepCompactNav(on), { immediate: true })

interface PageButton {
  view: (typeof PAGE_VIEWS)[number]
  icon: Component
  name: string
  /** With what its marks say, for screen readers. */
  label: string
  /** Beside its name only where it says more. */
  hint?: string
  count?: number
  waiting?: boolean
}
const pages = computed<PageButton[]>(() => [
  {
    view: 'inbox',
    icon: InboxIcon,
    name: 'Posteingang',
    label: ['Posteingang', inbox.attention && `${inbox.attention} offen`, inbox.waiting && 'ein Chat wartet auf eine Antwort'].filter(Boolean).join(', '),
    hint: `Was auf dich wartet · ${SHORTCUTS.nextWaiting.keys} springt zum nächsten Chat, der wartet`,
    count: inbox.attention,
    waiting: !!inbox.waiting,
  },
  { view: 'artifacts', icon: ShapesIcon, name: 'Artefakte', label: 'Artefakte' },
  {
    view: 'scheduled',
    icon: CalendarClockIcon,
    name: 'Geplant',
    // What runs on its own is worth a glance: how many tasks are on.
    label: scheduled.activeCount ? `Geplant, ${scheduled.activeCount} aktiv` : 'Geplant',
    count: scheduled.activeCount,
  },
  { view: 'usage', icon: ChartColumnIcon, name: 'Verbrauch', label: 'Verbrauch' },
])

const FILTERS: { value: SidebarFilter; label: string }[] = [
  { value: 'all', label: 'Alle' },
  { value: 'live', label: 'Aktiv' },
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
const counts = computed<Record<SidebarFilter, number>>(() => ({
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
</script>

<template>
  <aside class="flex h-full w-(--sidebar-width) shrink-0 flex-col">
    <div :class="cn('flex flex-col p-2', compact ? 'gap-1.5' : 'gap-1')">
      <Button
        :variant="compact ? 'outline' : 'ghost'"
        :class="cn('justify-start gap-2 px-2.5', compact && 'bg-card/60', onStartPage && 'bg-sidebar-accent dark:bg-sidebar-accent')"
        :aria-current="onStartPage ? 'page' : undefined"
        v-tooltip.right="`Neuer Chat (${SHORTCUTS.newChat.keys})`"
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
          <span v-if="page.count" class="text-[0.7rem] tabular-nums">{{ page.count }}</span>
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
          <span v-if="page.count" class="text-[0.7rem] text-muted-foreground tabular-nums">{{ page.count }}</span>
        </Button>
      </template>
    </div>

    <!-- The scroll bar's gutter always: „Aktiv“ is often short enough to need none, and the switch and rows
         would grow and shrink by its width with every change. The gutter is the right margin then.
         `relative`: absolutely placed elements in the rows (the devices' sr-only state) belong to the list
         and scroll and clip with it, instead of hanging below the window. -->
    <nav ref="nav" class="relative min-h-0 flex-1 overflow-y-auto pb-2 pl-2 [scrollbar-gutter:stable]">
      <SidebarPinned :now="now" />
      <!-- For the projects below, on every device; the pinned above stay as they are. -->
      <!-- A click keeps the focus where it was (the composer): held by the switch, the next key press
           would show its focus ring. Tab still reaches it, with the ring. -->
      <div class="mt-2 flex items-center gap-1">
        <SegmentedControl
          v-model="ui.sidebarFilter"
          :options="FILTERS"
          block
          size="sm"
          class="min-w-0 flex-1"
          aria-label="Welche Chats die Projekte zeigen"
          @mousedown.prevent
        >
          <template #option="{ option }">
            {{ option.label }}
            <span class="text-[0.7rem] tabular-nums opacity-60">{{ counts[option.value] }}</span>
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
      <SidebarTree :now="now" />
      <DeviceScope v-for="d in devices.devices" :key="d.id" :device="d.id">
        <SidebarDevice :device="d" :now="now" />
      </DeviceScope>
    </nav>

    <div class="flex flex-col gap-0.5 p-2">
      <Button
        variant="ghost"
        :class="cn('justify-start gap-2 px-2.5', ui.settingsOpen && 'bg-sidebar-accent')"
        v-tooltip.right="settingsHint ?? `Einstellungen (${SHORTCUTS.settings.keys})`"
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
  </aside>
</template>
