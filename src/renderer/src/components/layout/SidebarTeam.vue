<script setup lang="ts">
import { ChevronRightIcon } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import type { SessionMeta } from '@shared/types'
import { cn } from '@/lib/utils'
import { useDevice } from '@/stores/device'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import SidebarGroupState from './SidebarGroupState.vue'
import SidebarSession from './SidebarSession.vue'

/**
 * A chat of the sidebar with its helpers (shared/team.ts) below it. Folded to one line, with what they
 * do, so that a team doesn't fill the list; open while one of its chats is on screen, or a filter left
 * just these. Folded or opened by hand it stays so until that changes.
 */
const props = defineProps<{ meta: SessionMeta; helpers?: readonly SessionMeta[]; now: number; /** As `SidebarSession` has them. */ place?: string; deviceName?: string }>()
const sessions = useSessionsStore()
const ui = useUiStore()
const device = useDevice()

const wanted = computed(
  () =>
    ui.sidebarFilter === 'live' ||
    ui.sidebarTag !== null ||
    (ui.view === 'chat' && !!props.helpers && (sessions.activeId === props.meta.id || props.helpers.some((h) => h.id === sessions.activeId))),
)
const byHand = ref<boolean | null>(null)
watch(wanted, () => (byHand.value = null))
// One of the helpers is to be shown: Sidebar waits for its row.
watch(
  () => ui.sidebarReveal,
  (request) => {
    if (request && request.device === device && props.helpers?.some((h) => h.id === request.id)) byHand.value = true
  },
  { immediate: true },
)
const open = computed(() => byHand.value ?? wanted.value)
</script>

<template>
  <SidebarSession :meta="meta" :now="now" :place="place" :device-name="deviceName" />
  <template v-if="helpers?.length">
    <button
      type="button"
      data-list-row
      class="pointer-events-auto ml-4 flex items-center gap-1.5 rounded-lg py-1 pr-2 pl-1.5 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground"
      :aria-expanded="open"
      @click="byHand = !open"
    >
      <ChevronRightIcon :class="cn('size-3 shrink-0 transition-transform', open && 'rotate-90')" />
      <span class="flex-1 truncate">{{ helpers.length === 1 ? '1 Helfer' : `${helpers.length} Helfer` }}</span>
      <SidebarGroupState v-if="!open" :chats="helpers" />
    </button>
    <div v-if="open" class="ml-[1.375rem] flex flex-col gap-px border-l pl-1">
      <SidebarSession v-for="helper in helpers" :key="helper.id" :meta="helper" :now="now" />
    </div>
  </template>
</template>
