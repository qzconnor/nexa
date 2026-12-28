<script setup lang="ts">
import { CalendarClockIcon, MonitorIcon, PinIcon, SquareArrowOutUpRightIcon, TagIcon } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import type { SessionMeta } from '@shared/types'
import AccountDot from '@/components/accounts/AccountDot.vue'
import ChatMenuItems from '@/components/chat/ChatMenuItems.vue'
import MenuAt from '@/components/common/MenuAt.vue'
import { Spinner } from '@/components/ui/spinner'
import { useChatActions } from '@/composables/useChatActions'
import { useSessionDrag } from '@/composables/useSessionDrag'
import { chatMenu, type ChatAction } from '@/lib/chat-menu'
import { hideChatPreview, previewChat } from '@/lib/chat-preview'
import { backgroundText, STATE_LABELS } from '@/lib/chat-state'
import { formatAge } from '@/lib/format'
import { chatKey } from '@/lib/session-tree'
import { cn } from '@/lib/utils'
import { useAccountsStore } from '@/stores/accounts'
import { useChatWindowsStore } from '@/stores/chat-windows'
import { useDevice } from '@/stores/device'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import SessionMark from './SessionMark.vue'

/**
 * A chat in the sidebar: its state at a glance, its name and age; renaming and the like on right-click,
 * F2 and Delete on the row. Resting on it shows the rest (ChatPreview), so its marks have no tooltips.
 * Dragged onto another project or a folder in it, it moves there (see Sidebar).
 */
const props = defineProps<{
  meta: SessionMeta
  now: number
  /** Among the pinned on top: the project it is in, as they come from everywhere. */
  place?: string
  /** Among the pinned on top, a chat of another device: that device's name. */
  deviceName?: string
  /** Among the pinned on top: dragged, it takes another place there (SidebarPinned), also while it works. */
  sortable?: boolean
}>()
const sessions = useSessionsStore()
const ui = useUiStore()
const accounts = useAccountsStore()
const chatWindows = useChatWindowsStore()
/** A chat of another device: no windows of its own, no files of this one. */
const device = useDevice()
/** In a window of its own: a click brings that window to the front. */
const ownWindow = computed(() => !device && chatWindows.hasWindow(props.meta.id))

/**
 * Whose login the chat runs with, as a dot: only while its CLI has more than one account, and only for
 * another one than new chats get. On every row it would drown the dots of unread chats.
 */
const accountDot = computed(() => {
  if (accounts.ofProvider(props.meta.provider).length < 2) return undefined
  const id = accounts.sessionAccount(props.meta)
  return id === accounts.defaultId(props.meta.provider) ? undefined : accounts.get(id)
})

const background = computed(() => backgroundText(sessions.runtime(props.meta.id)))

const chat = useChatActions()
const drag = useSessionDrag()
/** Where the right-click was; from then on the row has its menu. */
const menuAt = shallowRef<{ x: number; y: number } | null>(null)
// As computeds, so that of hundreds of rows only those render again whose own chat, state or age changed.
const state = computed(() => chat.state(props.meta.id))
const active = computed(() => sessions.activeId === props.meta.id && ui.view === 'chat')
const age = computed(() => formatAge(props.meta.updatedAt, props.now))
const dragged = computed(() => drag?.dragging.value === props.meta.id)
const open = () => chat.open(props.meta.id)

/** The same actions as „Mehr“ in the chat's header, but for those that need the chat on screen. */
const menu = computed(() =>
  chatMenu({
    where: 'sidebar',
    pinned: !!props.meta.pinned,
    archived: !!props.meta.archived,
    remote: !!device,
    working: chat.working(props.meta.id),
    connected: sessions.runtime(props.meta.id).connected,
    window: ownWindow.value ? 'elsewhere' : 'main',
    syncNames: '',
  }),
)

// ── Renaming, in the row itself ──

/** What is typed; null: not being renamed. */
const typed = ref<string | null>(null)
const row = ref<HTMLButtonElement | null>(null)
const field = ref<HTMLInputElement | null>(null)

async function startRename(): Promise<void> {
  hideChatPreview()
  typed.value = props.meta.title
  await nextTick()
  field.value?.focus()
  field.value?.select()
}

/** `keyboard`: ended with a key, the row has the focus again, for the arrows to go on. */
async function endRename(save: boolean, keyboard = false): Promise<void> {
  // Enter takes the field away, whose blur then ends here a second time.
  if (typed.value === null) return
  const title = typed.value.trim()
  typed.value = null
  if (save && title) void chat.rename(props.meta, title)
  if (!keyboard) return
  await nextTick()
  row.value?.focus()
}

/** Picked in the menu, it starts once the menu has closed: closing gives the focus back to the row. */
let renameNext = false
function runMenu(action: ChatAction): void {
  if (action === 'rename') renameNext = true
  else chat.runMenu(props.meta, action)
}
function menuClosed(event: Event): void {
  if (!renameNext) return
  renameNext = false
  event.preventDefault()
  void startRename()
}

/** Gone at once, to be brought back from the toast; the focus goes to the row that takes its place. */
function removeByKey(event: KeyboardEvent): void {
  // Held down it would go through the list.
  if (event.repeat) return
  const rows = [...(row.value?.closest('nav')?.querySelectorAll<HTMLElement>('[data-list-row]') ?? [])]
  const at = rows.indexOf(row.value!)
  ;(rows[at + 1] ?? rows[at - 1])?.focus()
  void chat.remove(props.meta)
}

onBeforeUnmount(hideChatPreview)

function startDrag(event: DragEvent): void {
  if (!drag || !event.dataTransfer) return
  drag.dragging.value = props.meta.id
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-nexa-session', props.meta.id)
}

function endDrag(): void {
  if (!drag) return
  drag.dragging.value = null
  drag.target.value = null
}
</script>

<template>
  <!-- A field can't be in a button: while it is renamed, the row is a plain box with the same measures. -->
  <div v-if="typed !== null" class="flex min-w-0 items-center gap-1.5 rounded-lg bg-sidebar-accent px-2 py-1.5 text-[0.85rem] ring-1 ring-ring">
    <SessionMark :state="state" :provider="meta.provider" />
    <!-- Its keys end here: Escape would otherwise also stop the agent of the open chat. -->
    <input
      ref="field"
      v-model="typed"
      aria-label="Name des Chats"
      spellcheck="false"
      class="min-w-0 flex-1 bg-transparent outline-none"
      @keydown.enter.stop.prevent="!$event.isComposing && endRename(true, true)"
      @keydown.esc.stop.prevent="endRename(false, true)"
      @blur="endRename(true)"
    />
  </div>
  <!-- While its CLI works, the chat stays where it is: it can't be dragged then. -->
  <!-- A row for the arrow keys (useListKeys); its place counts for Ctrl+1–9 (useShortcuts). -->
  <button
    v-else
    ref="row"
    type="button"
    data-list-row
    data-chat-row
    :data-session-id="meta.id"
    :data-chat-key="chatKey(device, meta.id)"
    :aria-current="active ? 'page' : undefined"
    :draggable="sortable || (!!drag && !(state === 'running' || state === 'waiting'))"
    :class="
      cn(
        'group/session pointer-events-auto relative flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[0.85rem] transition-colors hover:bg-sidebar-accent/60',
        // What the user has read steps back behind what works, waits or is new.
        state || active ? 'font-medium' : 'text-foreground/70 hover:text-foreground',
        active && 'bg-sidebar-accent before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-primary',
        dragged && 'opacity-50',
      )
    "
    @click="open"
    @contextmenu.prevent="menuAt = { x: $event.clientX, y: $event.clientY }"
    @keydown.f2.exact.prevent="startRename"
    @keydown.delete.exact="$event.key === 'Delete' && removeByKey($event)"
    @mouseenter="previewChat($event.currentTarget as HTMLElement, device, meta.id)"
    @mouseleave="hideChatPreview"
    @dragstart="startDrag"
    @dragend="endDrag"
  >
    <!-- The account's color sits on the logo as a badge: the titles stay in line with the chats of one account. -->
    <span class="relative flex shrink-0">
      <SessionMark :state="state" :provider="meta.provider" />
      <AccountDot v-if="accountDot" :color="accountDot.color" class="absolute right-0 bottom-0 size-[5px] ring-[1.5px] ring-sidebar" />
    </span>
    <span class="min-w-0 flex-1 truncate">{{ meta.title }}</span>
    <span v-if="state" class="sr-only">{{ STATE_LABELS[state] }}</span>
    <MonitorIcon v-if="deviceName" :aria-label="`Auf ${deviceName}`" class="size-3 shrink-0 text-muted-foreground" />
    <span v-if="place" class="max-w-[30%] shrink truncate text-[0.7rem] font-normal text-muted-foreground">{{ place }}</span>
    <!-- Up there under „Angeheftet“ the pin would say it twice. -->
    <PinIcon v-else-if="meta.pinned" class="size-3 shrink-0 text-muted-foreground" />
    <span v-if="background" :aria-label="background" role="img" class="flex size-3 shrink-0 items-center justify-center">
      <Spinner class="size-2.5 text-muted-foreground" />
    </span>
    <TagIcon v-if="meta.tags?.length" :aria-label="`Schlagwörter: ${meta.tags.join(', ')}`" class="size-3 shrink-0 text-muted-foreground" />
    <CalendarClockIcon v-if="meta.scheduledTask" aria-label="Von einer geplanten Aufgabe" class="size-3 shrink-0 text-muted-foreground" />
    <SquareArrowOutUpRightIcon v-if="ownWindow" aria-label="In eigenem Fenster" class="size-3 shrink-0 text-muted-foreground" />
    <span class="shrink-0 text-[0.7rem] font-normal text-muted-foreground tabular-nums">{{ age }}</span>
  </button>
  <MenuAt v-if="menuAt" :at="menuAt" class="w-56" @close-auto-focus="menuClosed">
    <ChatMenuItems kind="context" :meta="meta" :groups="menu" @select="runMenu" />
  </MenuAt>
</template>
