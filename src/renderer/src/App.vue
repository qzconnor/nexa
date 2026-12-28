<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue'
import type { AppDialogRequest } from '@shared/types'
import BrowserLayer from '@/components/browser/BrowserLayer.vue'
import AppTooltip from '@/components/common/AppTooltip.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import EditMenu from '@/components/common/EditMenu.vue'
import AppSkeleton from '@/components/layout/AppSkeleton.vue'
import DeviceScope from '@/components/layout/DeviceScope.vue'
import Sidebar from '@/components/layout/Sidebar.vue'
import SidebarOverlay from '@/components/layout/SidebarOverlay.vue'
import SidebarRail from '@/components/layout/SidebarRail.vue'
import TitleBar from '@/components/layout/TitleBar.vue'
import CommandPalette from '@/components/palette/CommandPalette.vue'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Toaster } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAgentNotifications } from '@/composables/useAgentNotifications'
import { useChatActions } from '@/composables/useChatActions'
import { useIdleDialogs } from '@/composables/useIdleDialogs'
import { useShortcuts } from '@/composables/useShortcuts'
import { useThemeSync } from '@/composables/useThemeSync'
import { isChatWindow, ownChat } from '@/lib/chat-window'
import { attempt, errorMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'
import { useAccountsStore } from '@/stores/accounts'
import { useAppStore } from '@/stores/app'
import { useBrowsersStore } from '@/stores/browsers'
import { useChatWindowsStore } from '@/stores/chat-windows'
import { useShownDeviceStore } from '@/stores/device'
import { useDevicesStore } from '@/stores/devices'
import { useProjectsStore } from '@/stores/projects'
import { useProvidersStore } from '@/stores/providers'
import { useScheduledStore } from '@/stores/scheduled'
import { useServerLinkStore } from '@/stores/server-link'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useThemesStore } from '@/stores/themes'
import { useUiStore } from '@/stores/ui'
import { useUpdatesStore } from '@/stores/updates'
import HomeView from '@/views/HomeView.vue'

/*
 * The chat, with everything it shows (a third of the code the window has at the start): the start page
 * comes up without it, so it loads right after the first frames (`WARM_UP_MS`), or when a chat opens.
 */
const loadChatView = () => import('@/components/chat/ChatView.vue')
const ChatView = defineAsyncComponent(loadChatView)
if (ownChat) void loadChatView().catch(() => undefined)

/* Pages that aren't on screen at the start come as chunks of their own, once they are opened. */
const ArtifactsView = defineAsyncComponent(() => import('@/views/ArtifactsView.vue'))
const InboxView = defineAsyncComponent(() => import('@/views/InboxView.vue'))
const ScheduledView = defineAsyncComponent(() => import('@/views/ScheduledView.vue'))
const UsageView = defineAsyncComponent(() => import('@/views/UsageView.vue'))
const SetupView = defineAsyncComponent(() => import('@/views/SetupView.vue'))

const settings = useSettingsStore()
const themes = useThemesStore()
const app = useAppStore()
const browsers = useBrowsersStore()
const providers = useProvidersStore()
const accounts = useAccountsStore()
const projects = useProjectsStore()
const sessions = useSessionsStore()
const ui = useUiStore()
const chatWindows = useChatWindowsStore()
const scheduled = useScheduledStore()
const shown = useShownDeviceStore()
/** The chats of the device the main area shows: this one's, or another's (Remote Control). */
const shownSessions = computed(() => useSessionsStore(shown.device))

/** Under the title bar, where no button of the chat sits (`--titlebar-height`, main.css). */
const TOAST_OFFSET = { top: 'calc(var(--titlebar-height) + 0.75rem)', right: '1rem' }

/** After the window is up, before anyone has clicked: what the first chat needs, its code font too. */
const WARM_UP_MS = 300

const ready = ref(false)
const fatal = ref<string | null>(null)
/** Not on screen at the start either: chunks that come when the window has time, or when one opens. */
const dialogs = useIdleDialogs(
  [
    { component: defineAsyncComponent(() => import('@/components/settings/SettingsDialog.vue')), wanted: () => ui.settingsOpen },
    { component: defineAsyncComponent(() => import('@/components/themes/ThemeEditorDialog.vue')), wanted: () => ui.themeEditorRequest !== null },
    { component: defineAsyncComponent(() => import('@/components/accounts/AccountFormDialog.vue')), wanted: () => accounts.formRequest !== null },
    { component: defineAsyncComponent(() => import('@/components/accounts/AccountLoginDialog.vue')), wanted: () => accounts.loginId !== null },
    { component: defineAsyncComponent(() => import('@/components/layout/FolderPromptDialog.vue')), wanted: () => ui.promptTarget !== null },
    { component: defineAsyncComponent(() => import('@/components/layout/StartCommandsDialog.vue')), wanted: () => ui.startCommandsProject !== null },
    { component: defineAsyncComponent(() => import('@/components/layout/ChatCleanupDialog.vue')), wanted: () => ui.cleanupProject !== undefined },
    { component: defineAsyncComponent(() => import('@/components/layout/ChatTagsDialog.vue')), wanted: () => ui.tagsRequest !== null },
    { component: defineAsyncComponent(() => import('@/components/layout/TemplateDialog.vue')), wanted: () => ui.templateRequest !== null },
    { component: defineAsyncComponent(() => import('@/components/layout/WorktreeDialog.vue')), wanted: () => ui.worktreeRequest !== null },
    { component: defineAsyncComponent(() => import('@/components/settings/SettingsImportDialog.vue')), wanted: () => ui.settingsImport !== null },
    ...(isChatWindow ? [] : [{ component: defineAsyncComponent(() => import('@/components/scheduled/ScheduledTaskDialog.vue')), wanted: () => scheduled.dialog !== null }]),
  ],
  ready,
)
const { theme } = useThemeSync(ready)

// Ctrl+, the settings, Ctrl+Shift+A/P the quick open, Ctrl+Tab and Ctrl+1–9 the chats (shared/shortcuts.ts).
useShortcuts(ready)
// What the agents send with `notify`, as toasts in whichever window main picks.
useAgentNotifications()

// The chat in view: its notification has been seen, and it gets none while the window is in front.
watch(
  () => (ready.value && ui.view === 'chat' ? (sessions.active?.id ?? null) : null),
  (id) => void window.api.notifications.viewing(id).catch(() => undefined),
  { immediate: true },
)

const sidebarDocked = computed(() => ui.sidebarDocked && !isChatWindow)
const serverLink = useServerLinkStore()

if (isChatWindow) {
  // The taskbar and Alt+Tab name the chat.
  watch(
    () => sessions.active?.title,
    (title) => (document.title = title ? `${title} – Nexa` : 'Nexa'),
    { immediate: true },
  )
  // Its chat is gone (deleted elsewhere): nothing left to show.
  watch(
    () => ready.value && !sessions.active,
    (gone) => {
      if (gone) void chatWindows.closeOwn()
    },
  )
} else {
  // The open chat went into a window of its own (or came up there at the start): the start page here.
  const chatActions = useChatActions()
  watch(
    () => ui.view === 'chat' && chatWindows.elsewhere(sessions.activeId),
    (gone) => {
      if (gone) chatActions.newChat(sessions.active?.projectId ?? null)
    },
  )
  // A chat in a window of its own is held there: this window lets go of its items (`unload`).
  watch(
    () => [...chatWindows.ids].filter((id) => id !== sessions.activeId),
    (ids) => ids.forEach((id) => sessions.unload(id)),
    { immediate: true },
  )

  // What the main process asks or tells (quitting while chats work, `nx` failing): in the app's own
  // dialog, never a native box. Asked before the page listened, it comes with `pendingDialogs`.
  const shownDialogs = new Set<number>()
  const showDialog = ({ id, ...options }: AppDialogRequest) => {
    if (shownDialogs.has(id)) return
    shownDialogs.add(id)
    void ui.confirm(options).then((ok) => window.api.app.answerDialog(id, ok))
  }
  window.api.app.onDialog(showDialog)
  void window.api.app
    .pendingDialogs()
    .then((list) => list.forEach(showDialog))
    .catch(() => undefined)
}

/** A chat's own window: its chat, with what came along from the main window. */
async function openOwnChat(id: string): Promise<void> {
  ui.view = 'chat'
  // Deleted meanwhile: the window closes once it is up (see above).
  if (!sessions.get(id)) return
  const handoff = await window.api.chatWindows.takeHandoff(id).catch(() => null)
  if (handoff) chatWindows.apply(id, handoff)
  await sessions.open(id)
}

/** Runs `action` now, or once the window is up: main asks as soon as the page is loaded. */
function onceReady(action: () => void): void {
  if (ready.value) return action()
  watch(ready, action, { once: true, flush: 'sync' })
}

if (!ownChat) {
  // `nx` or the local API asks for a session.
  window.api.sessions.onShow((id) =>
    onceReady(() => {
      ui.view = 'chat'
      void attempt(() => sessions.open(id), 'Chat ließ sich nicht öffnen')
    }),
  )
  // `nx -r` without an id: the folder's chats to pick from, as Claude Code's `--resume` offers them.
  window.api.sessions.onFind((query) =>
    onceReady(() => {
      ui.paletteQuery = query
      ui.paletteOpen = true
    }),
  )
  // A notification about an account's limits or login.
  window.api.settings.onOpen((section) => onceReady(() => ui.openSettings(section)))
}

onMounted(async () => {
  try {
    const settingsLoaded = settings.load()
    await Promise.all([
      settingsLoaded,
      app.load(),
      themes.load().catch((error) => console.error('[themes]', error)),
      // Which CLIs are on, whose models it asks for, stands in the settings.
      settingsLoaded.then(() => providers.load()),
      accounts.load(),
      projects.load(),
      sessions.load(),
    ])
    if (ownChat) await openOwnChat(ownChat)
    ready.value = true
    setTimeout(() => {
      void loadChatView().catch(() => undefined)
      void document.fonts.load('1em "Geist Mono Variable"').catch(() => undefined)
    }, WARM_UP_MS)
    // After the window is up: the hints about a new version or an update just installed are toasts,
    // in the main window only.
    if (!isChatWindow) {
      void useUpdatesStore()
        .load()
        .catch((error) => console.error('[updates]', error))
      // The sidebar counts the tasks that run on their own.
      void scheduled
        .load()
        .catch((error) => console.error('[scheduled]', error))
      // Whether there is a server, and the other devices it connects: their chats in the sidebar.
      void serverLink.load().catch((error) => console.error('[nexa-server]', error))
      useDevicesStore().start()
    }
  } catch (error) {
    fatal.value = errorMessage(error)
  }
})
</script>

<template>
  <TooltipProvider :delay-duration="400">
    <div v-if="ready" class="flex h-full flex-col" :style="ui.sidebarStyle">
      <TitleBar />
      <div class="relative flex min-h-0 flex-1">
        <Sidebar v-if="sidebarDocked" />
        <SidebarRail v-else-if="!isChatWindow" />
        <!-- The page sits as a panel in the window's frame (title bar and sidebar share its colour). -->
        <main
          :class="
            cn(
              'relative isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-t bg-surface',
              !isChatWindow && 'rounded-tl-xl border-l',
              // The large browser reaches over the sidebar, and its page can't leave this element (BrowserLayer).
              browsers.large && 'z-45 overflow-visible',
            )
          "
        >
          <!-- The chat and the start page of the device whose chat was opened last, with its stores. -->
          <DeviceScope v-if="ui.view === 'chat' && shownSessions.active" :key="`chat:${shown.device ?? ''}`" :device="shown.device">
            <ChatView />
          </DeviceScope>
          <!-- A chat's own window shows that chat and nothing else. -->
          <template v-else-if="!isChatWindow">
            <InboxView v-if="ui.view === 'inbox'" />
            <ArtifactsView v-else-if="ui.view === 'artifacts'" />
            <ScheduledView v-else-if="ui.view === 'scheduled'" />
            <UsageView v-else-if="ui.view === 'usage'" />
            <!-- Chats stay reachable; only this device's start page waits for the setup. -->
            <SetupView v-else-if="!shown.device && !settings.settings.setup.done" />
            <DeviceScope v-else :key="`home:${shown.device ?? ''}`" :device="shown.device">
              <HomeView />
            </DeviceScope>
          </template>
          <div v-else class="flex flex-1 items-center justify-center"><Spinner class="size-5 text-muted-foreground" /></div>
          <!-- The pages of the chats' browsers, placed over the open chat's browser panel. -->
          <BrowserLayer />
        </main>
        <SidebarOverlay v-if="ui.sidebarOverlay && !isChatWindow" />
      </div>
    </div>
    <div v-else-if="fatal" class="app-drag flex h-full items-center justify-center">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>Start fehlgeschlagen</EmptyTitle>
          <EmptyDescription class="selectable">{{ fatal }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
    <AppSkeleton v-else />
    <template v-if="ready">
      <!-- In a chat's own window the main window's quick open comes instead (ui.openPalette). -->
      <CommandPalette v-if="!isChatWindow" />
      <component :is="dialog.component" v-for="(dialog, i) in dialogs" :key="i" />
    </template>
    <ConfirmDialog />
    <!-- The menu of a right click into a text field or onto selected text, from the start on. -->
    <EditMenu />
    <AppTooltip />
    <!-- At the top, under the title bar: at the bottom they covered the composer's send button for seconds. -->
    <Toaster :theme="theme.mode" position="top-right" :offset="TOAST_OFFSET" :mobile-offset="TOAST_OFFSET" close-button />
  </TooltipProvider>
</template>
