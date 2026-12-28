<script setup lang="ts">
import { ArchiveIcon, ChevronRightIcon } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { hasTag } from '@shared/session-tags'
import { archivedChats, chatKey } from '@/lib/session-tree'
import { cn } from '@/lib/utils'
import { useDevicesStore } from '@/stores/devices'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import DeviceScope from './DeviceScope.vue'
import SidebarSession from './SidebarSession.vue'

/**
 * The archived chats at the end of the sidebar, of this device and every other one shown, the latest
 * first; folded until the user looks for one. Their menu takes them out again. With a tag picked, those
 * that have it; under „Aktiv“ none, as they are put away.
 */
defineProps<{ now: number }>()
const ui = useUiStore()
const devices = useDevicesStore()

const PAGE = 20
const limit = ref(PAGE)
const open = ref(false)
watch(open, () => (limit.value = PAGE))

const rows = computed(() => {
  if (ui.sidebarFilter === 'live') return []
  const tag = ui.sidebarTag
  const sources = [{ id: null, name: undefined }, ...devices.devices.filter((d) => d.state === 'ready').map((d) => ({ id: d.id, name: d.name }))]
  return sources
    .flatMap(({ id, name }) => {
      const projects = useProjectsStore(id)
      const chats = archivedChats(useSessionsStore(id).metas, new Set(projects.projects.map((p) => p.id)))
      return chats
        .filter((meta) => tag === null || hasTag(meta.tags, tag))
        .map((meta) => ({ key: chatKey(id, meta.id), device: id, deviceName: name, meta, place: projects.get(meta.projectId)?.name }))
    })
    .sort((a, b) => b.meta.updatedAt - a.meta.updatedAt)
})
</script>

<template>
  <!-- `data-archive`: its rows don't count for Ctrl+Tab and Ctrl+1–9 (useShortcuts). -->
  <section v-if="rows.length" data-list-group data-archive class="mt-2 border-t border-sidebar-border pt-1 pb-1">
    <button type="button" data-list-row :aria-expanded="open" class="flex w-full items-center gap-1.5 rounded-lg py-1.5 pr-2.5 pl-2 text-left" @click="open = !open">
      <ArchiveIcon class="size-3 shrink-0 text-muted-foreground" />
      <span class="text-[0.72rem] font-medium tracking-wide text-muted-foreground uppercase">Archiv</span>
      <ChevronRightIcon :class="cn('size-3 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')" />
      <span class="ml-auto text-[0.7rem] text-muted-foreground tabular-nums">{{ rows.length }}</span>
    </button>
    <div v-if="open" class="flex flex-col gap-px">
      <DeviceScope v-for="row in rows.slice(0, limit)" :key="row.key" :device="row.device">
        <SidebarSession :meta="row.meta" :now="now" :place="row.place" :device-name="row.deviceName" />
      </DeviceScope>
      <button
        v-if="rows.length > limit"
        type="button"
        data-list-row
        class="rounded-lg py-1 pr-2 pl-7 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground"
        @click="limit += PAGE"
      >
        {{ rows.length - limit }} weitere
      </button>
    </div>
  </section>
</template>
