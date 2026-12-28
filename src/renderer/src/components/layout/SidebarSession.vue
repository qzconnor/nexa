<script setup lang="ts">
import { CalendarClockIcon, MonitorIcon, PinIcon, SquareArrowOutUpRightIcon, TagIcon } from '@lucide/vue'
import { computed, shallowRef } from 'vue'
import type { SessionMeta } from '@shared/types'
import AccountDot from '@/components/accounts/AccountDot.vue'
import ChatMenuItems from '@/components/chat/ChatMenuItems.vue'
import MenuAt from '@/components/common/MenuAt.vue'
import ProviderIcon from '@/components/common/ProviderIcon.vue'
import { Spinner } from '@/components/ui/spinner'
import { useChatActions } from '@/composables/useChatActions'
import { useSessionDrag } from '@/composables/useSessionDrag'
import { chatMenu } from '@/lib/chat-menu'
import { formatAge } from '@/lib/format'
import { chatKey } from '@/lib/session-tree'
import { cn } from '@/lib/utils'
import { useAccountsStore } from '@/stores/accounts'
import { useChatWindowsStore } from '@/stores/chat-windows'
import { useDevice } from '@/stores/device'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'

/**
 * A chat in the sidebar: its state at a glance, its name and age; renaming and the like on right-click.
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
/** Where it works, and on which device when it is another's. */
const placeTitle = computed(() => (props.deviceName && props.meta.cwd ? `${props.deviceName}: ${props.meta.cwd}` : props.meta.cwd))

/** Whose login the chat runs with; only worth naming while its CLI has more than one account. */
const account = computed(() => (accounts.ofProvider(props.meta.provider).length > 1 ? accounts.get(accounts.sessionAccount(props.meta)) : undefined))
/** Its dot only for another account than new chats get: on every row it would drown the dots of unread chats. */
const accountDot = computed(() => (account.value && account.value.id !== accounts.defaultId(props.meta.provider) ? account.value : undefined))

/**
 * Agents and shells its CLI runs in the background, also after the turn: they ask and answer later, so
 * the chat shows that it isn't done, without hiding whether it is unread.
 */
const background = computed(() => {
  const running = sessions.runtime(props.meta.id).background
  if (!running) return null
  const agents = running.agents === 1 ? '1 Agent' : running.agents ? `${running.agents} Agents` : ''
  const shells = running.shells === 1 ? '1 Shell' : running.shells ? `${running.shells} Shells` : ''
  return `Im Hintergrund: ${[agents, shells].filter(Boolean).join(', ')}`
})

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
  <!-- While its CLI works, the chat stays where it is: it can't be dragged then. -->
  <!-- A row for the arrow keys (useListKeys); its place counts for Ctrl+1–9 (useShortcuts). -->
  <button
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
    @dragstart="startDrag"
    @dragend="endDrag"
  >
    <!-- The account's color sits on the logo as a badge: the titles stay in line with the chats of one account. -->
    <span v-tooltip="account ? `Account: ${account.name}` : undefined" class="relative flex size-3.5 shrink-0 items-center justify-center">
      <Spinner v-if="state === 'running'" class="size-3 text-primary" />
      <span v-else-if="state === 'waiting'" class="pulse-ring size-2 rounded-full bg-warning" />
      <span v-else-if="state === 'unread'" class="size-2 rounded-full bg-primary" />
      <span v-else-if="state === 'error'" class="size-2 rounded-full bg-destructive" />
      <ProviderIcon v-else :provider="meta.provider" class="size-3 opacity-60" />
      <AccountDot v-if="accountDot" :color="accountDot.color" class="absolute right-0 bottom-0 size-[5px] ring-[1.5px] ring-sidebar" />
    </span>
    <span class="min-w-0 flex-1 truncate">{{ meta.title }}</span>
    <MonitorIcon
      v-if="deviceName"
      v-tooltip="`Auf ${deviceName}`"
      :aria-label="`Auf ${deviceName}`"
      class="size-3 shrink-0 text-muted-foreground"
    />
    <span v-if="place" class="max-w-[30%] shrink truncate text-[0.7rem] font-normal text-muted-foreground" :title="placeTitle">{{ place }}</span>
    <!-- Up there under „Angeheftet“ the pin would say it twice. -->
    <PinIcon v-else-if="meta.pinned" class="size-3 shrink-0 text-muted-foreground" />
    <span v-if="background" v-tooltip="background" :aria-label="background" class="flex size-3 shrink-0 items-center justify-center">
      <Spinner class="size-2.5 text-muted-foreground" />
    </span>
    <TagIcon
      v-if="meta.tags?.length"
      v-tooltip="meta.tags.join(', ')"
      :aria-label="`Schlagwörter: ${meta.tags.join(', ')}`"
      class="size-3 shrink-0 text-muted-foreground"
    />
    <CalendarClockIcon
      v-if="meta.scheduledTask"
      v-tooltip="`Geplante Aufgabe: ${meta.scheduledTask.name}`"
      aria-label="Von einer geplanten Aufgabe"
      class="size-3 shrink-0 text-muted-foreground"
    />
    <SquareArrowOutUpRightIcon
      v-if="ownWindow"
      v-tooltip="'In eigenem Fenster: Klicken holt es nach vorn'"
      aria-label="In eigenem Fenster"
      class="size-3 shrink-0 text-muted-foreground"
    />
    <span class="shrink-0 text-[0.7rem] font-normal text-muted-foreground tabular-nums">{{ age }}</span>
  </button>
  <MenuAt v-if="menuAt" :at="menuAt" class="w-56">
    <ChatMenuItems kind="context" :meta="meta" :groups="menu" @select="(action) => chat.runMenu(meta, action)" />
  </MenuAt>
</template>
