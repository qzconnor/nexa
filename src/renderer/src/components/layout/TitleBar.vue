<script setup lang="ts">
import { FolderIcon, PanelLeftIcon } from '@lucide/vue'
import { computed } from 'vue'
import { PROVIDER_IDS, type ProviderId } from '@shared/chat'
import { subfolderSegments } from '@shared/folders'
import AppLogo from '@/components/common/AppLogo.vue'
import GitBranchChip from '@/components/common/GitBranchChip.vue'
import { Button } from '@/components/ui/button'
import { isChatWindow } from '@/lib/chat-window'
import { useShortcutKeys } from '@/lib/shortcut-keys'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/stores/app'
import { useShownDeviceStore } from '@/stores/device'
import { useDevicesStore } from '@/stores/devices'
import { useProjectsStore } from '@/stores/projects'
import { useProvidersStore } from '@/stores/providers'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import DeviceScope from './DeviceScope.vue'
import TitleBarNotifications from './TitleBarNotifications.vue'
import TitleBarSearch from './TitleBarSearch.vue'
import TitleBarUsage from './TitleBarUsage.vue'

/**
 * The title bar: logo, the sidebar's button, the open chat's project and branch, the quick open's
 * search, the usage of the CLIs that count now and the bell of the notifications. The caption buttons are Electron's titleBarOverlay on the right, so that
 * area stays free. A chat's own window has no sidebar and no quick open: logo, project, usage, bell.
 */
const app = useAppStore()
const ui = useUiStore()
const { withKeys } = useShortcutKeys()
/** A chat's own window has no sidebar. */
const sidebarOpen = computed(() => ui.sidebarDocked && !isChatWindow)

/** The device whose chat is open: another one's (Remote Control) names its project too, its folder lies there. */
const shownDevice = useShownDeviceStore()
/**
 * Whose limits count: the device whose chat or start page is on screen. Another device's chat runs
 * with that device's accounts, so its usage is that device's, not this one's.
 */
const usageDevice = computed(() => (ui.view === 'chat' || ui.view === 'home' ? shownDevice.device : null))

/**
 * The CLIs that count now: in a chat those it ran with (both after a switch), elsewhere the one new
 * chats start with. Limits of a CLI the chat doesn't use, or one switched off, would only be noise.
 */
const shown = computed<ProviderId[]>(() => {
  const providers = useProvidersStore(usageDevice.value)
  const meta = ui.view === 'chat' ? useSessionsStore(usageDevice.value).active : null
  const wanted = meta ? PROVIDER_IDS.filter((id) => id === meta.provider || meta.cli[id]) : [useSettingsStore(usageDevice.value).settings.defaults.provider]
  const list = wanted.filter((id) => providers.available.includes(id))
  return list.length ? list : providers.available.slice(0, 1)
})
const open = computed(() => {
  const store = useSessionsStore(shownDevice.device)
  return ui.view === 'chat' ? store.active : null
})
/** Where the open chat's agent works. */
const project = computed(() => (open.value ? useProjectsStore(shownDevice.device).get(open.value.projectId) : undefined))
/** The folder itself: the project's, or one in it the chat works in. */
const cwd = computed(() => (project.value ? (useSessionsStore(shownDevice.device).cwdOf(open.value) ?? project.value.path) : null))
/**
 * The way from the project to the chat's folder, e.g. `nexa/src`; empty for the project's own. Empty
 * for a chat's worktree too: the branch chip names it (`worktree-<name>`), and `.claude/worktrees/`
 * would push the project's name out.
 */
const subfolder = computed(() => {
  if (!project.value || !cwd.value) return ''
  const worktree = open.value?.worktree
  if (worktree && cwd.value === worktree.path) return ''
  return subfolderSegments(cwd.value, project.value.path).join('/')
})

function openProject(): void {
  if (cwd.value && !shownDevice.device) void window.api.app.openPath(cwd.value)
}

/** Another device's branch is read there: only while it lets this one read its folders. */
const devices = useDevicesStore()
const showBranch = computed(() => devices.can(shownDevice.device, 'read'))
</script>

<template>
  <header
    :data-unfocused="!app.windowState.focused || undefined"
    class="app-drag flex h-(--titlebar-height) shrink-0 items-center gap-1 pr-(--caption-buttons-width) pl-3"
  >
    <!-- As wide as the sidebar while it is open, so the project starts above the page's corner. A
         narrower window takes that room back first (the high shrink factor), before the project, the
         search or the usage give way; it ends at the logo and the button. -->
    <div
      :class="
        cn('flex items-center', sidebarOpen ? 'min-w-max shrink-[1000] basis-[calc(var(--sidebar-width)-0.75rem)]' : 'shrink-0')
      "
    >
      <div class="flex items-center gap-2.5 transition-opacity in-data-unfocused:opacity-75">
        <AppLogo class="size-5" />
        <span class="text-md font-semibold tracking-tight">Nexa</span>
      </div>
      <Button
        v-if="!isChatWindow"
        variant="ghost"
        size="icon-sm"
        class="app-no-drag ml-2 text-muted-foreground"
        aria-label="Seitenleiste"
        :aria-pressed="ui.sidebarShown"
        v-tooltip.bottom="withKeys(`Seitenleiste ${ui.sidebarShown ? 'einklappen' : 'ausklappen'}`, 'sidebar')"
        @click="ui.toggleSidebar()"
      >
        <PanelLeftIcon />
      </Button>
    </div>
    <!-- The search in the middle above the page, between the open chat's place and the usage. The right
         column never gets narrower than the usage: the search moves left rather than cover it. Its
         natural width (`w-max`) is its basis, so the room left of it goes before any of it does. -->
    <div
      :class="
        cn(
          'grid h-full w-max min-w-0 flex-auto items-center gap-2',
          isChatWindow
            ? 'grid-cols-[minmax(0,1fr)_minmax(max-content,auto)]'
            : 'grid-cols-[minmax(0,1fr)_minmax(11rem,min(30rem,42%))_minmax(max-content,1fr)]',
        )
      "
    >
      <!-- Clipped: in a very narrow window the folder's icon and the branch would reach over the search. -->
      <div
        :class="cn('flex min-w-0 items-center gap-1.5 overflow-x-clip transition-opacity in-data-unfocused:opacity-75', !sidebarOpen && 'ml-2')"
      >
        <template v-if="project">
          <button
            type="button"
            class="app-no-drag flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-3sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            :aria-label="shownDevice.device ? `Projekt ${project.name}` : `Projektordner ${project.name} öffnen`"
            v-tooltip="shownDevice.device ? cwd : `${cwd} · Klicken öffnet den Ordner`"
            @click="openProject"
          >
            <FolderIcon class="size-3.5 shrink-0" />
            <!-- Gives way to the subfolder slowly: the project is what tells chats apart. -->
            <span class="shrink-[0.25] truncate font-medium">{{ project.name }}</span>
            <span v-if="subfolder" class="truncate">/ {{ subfolder }}</span>
          </button>
          <!-- The branch is read from the disk of the device the chat is on. -->
          <DeviceScope v-if="showBranch" :key="shownDevice.device ?? ''" :device="shownDevice.device">
            <GitBranchChip :cwd="cwd ?? project.path" class="min-w-0" />
          </DeviceScope>
        </template>
      </div>
      <TitleBarSearch v-if="!isChatWindow" />
      <div class="mr-2 flex items-center justify-end gap-1 transition-opacity in-data-unfocused:opacity-75">
        <!-- Read on that device's stores: its accounts, its chat's account, its limits. -->
        <DeviceScope :key="usageDevice ?? ''" :device="usageDevice">
          <TitleBarUsage v-for="id in shown" :key="id" :provider="id" />
        </DeviceScope>
        <TitleBarNotifications />
      </div>
    </div>
  </header>
</template>
