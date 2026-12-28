<script setup lang="ts">
import { SettingsIcon, SquarePenIcon } from '@lucide/vue'
import { computed } from 'vue'
import type { SessionMeta } from '@shared/types'
import { Button } from '@/components/ui/button'
import { useChatActions } from '@/composables/useChatActions'
import { useSidebarNav } from '@/composables/useSidebarNav'
import { chatKey, orderPinned } from '@/lib/session-tree'
import { useShortcutKeys } from '@/lib/shortcut-keys'
import { cn } from '@/lib/utils'
import { useDevicesStore } from '@/stores/devices'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import ChatPreview from './ChatPreview.vue'
import DeviceScope from './DeviceScope.vue'
import SidebarRailChat from './SidebarRailChat.vue'

/**
 * The sidebar folded to a narrow strip: its pages as icons, and of the chats those one goes back to,
 * the pinned ones and those that work, wait or are new, with the open one. The rest is a click (or
 * Strg+B, or the quick open) away.
 */
const ui = useUiStore()
const devices = useDevicesStore()
const nav = useSidebarNav()
const { withKeys } = useShortcutKeys()

interface RailChat {
  key: string
  device: string | null
  meta: SessionMeta
}

const chats = computed(() => {
  const all = [null, ...devices.devices.filter((d) => d.state === 'ready').map((d) => d.id)].flatMap((device): RailChat[] => {
    const sessions = useSessionsStore(device)
    const projects = new Set(useProjectsStore(device).projects.map((p) => p.id))
    const { state } = useChatActions(device)
    return sessions.metas
      .filter((m) => m.id === sessions.activeId || (!m.archived && projects.has(m.projectId) && (m.pinned || state(m.id))))
      .map((meta) => ({ key: chatKey(device, meta.id), device, meta }))
  })
  return {
    pinned: orderPinned(all.filter((c) => c.meta.pinned), ui.pinnedOrder),
    others: all.filter((c) => !c.meta.pinned).sort((a, b) => b.meta.updatedAt - a.meta.updatedAt),
  }
})
const groups = computed(() => [chats.value.pinned, chats.value.others].filter((g) => g.length))
</script>

<template>
  <aside aria-label="Seitenleiste" class="flex h-full w-(--sidebar-rail-width) shrink-0 flex-col items-center gap-1 py-2">
    <Button
      variant="outline"
      size="icon"
      :class="cn('bg-card/60', nav.onStartPage.value && 'bg-sidebar-accent dark:bg-sidebar-accent')"
      aria-label="Neuer Chat"
      :aria-current="nav.onStartPage.value ? 'page' : undefined"
      v-tooltip.right="withKeys('Neuer Chat', 'newChat')"
      @click="nav.newChat"
    >
      <SquarePenIcon />
    </Button>
    <Button
      v-for="page in nav.pages.value"
      :key="page.view"
      variant="ghost"
      size="icon"
      :class="cn('relative text-muted-foreground', ui.view === page.view && 'bg-sidebar-accent text-foreground')"
      :aria-label="page.label"
      :aria-current="ui.view === page.view ? 'page' : undefined"
      v-tooltip.right="page.hint ? `${page.name}: ${page.hint}` : page.name"
      @click="ui.view = page.view"
    >
      <component :is="page.icon" />
      <span v-if="page.waiting" class="pulse-ring absolute top-1 right-1 size-2 rounded-full bg-warning" />
      <span v-else-if="page.count" class="absolute top-0 right-0.5 text-2xs tabular-nums">{{ page.count }}</span>
    </Button>
    <!-- The marks on the chats' corners reach over their edge: the padding keeps the scrolling box from cutting them. -->
    <div class="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto py-1 [scrollbar-width:none]">
      <template v-for="(group, i) in groups" :key="i">
        <div class="my-1 h-px w-5 shrink-0 bg-sidebar-border" />
        <DeviceScope v-for="c in group" :key="c.key" :device="c.device">
          <SidebarRailChat :meta="c.meta" />
        </DeviceScope>
      </template>
    </div>
    <Button
      variant="ghost"
      size="icon"
      :class="cn('relative', ui.settingsOpen && 'bg-sidebar-accent')"
      aria-label="Einstellungen"
      v-tooltip.right="nav.settingsHint.value ?? withKeys('Einstellungen', 'settings')"
      @click="nav.openSettings"
    >
      <SettingsIcon />
      <span v-if="nav.settingsHint.value" class="absolute top-1 right-1 size-2 rounded-full bg-success" aria-hidden="true" />
    </Button>
    <ChatPreview />
  </aside>
</template>
