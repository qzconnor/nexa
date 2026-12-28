<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { hasTag } from '@shared/session-tags'
import { groupByTime } from '@/lib/recent-chats'
import { chatKey, helpersByChat } from '@/lib/session-tree'
import { useDevicesStore } from '@/stores/devices'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import DeviceScope from './DeviceScope.vue'
import SidebarTeam from './SidebarTeam.vue'

/**
 * „Zuletzt“ in place of the projects: the chats of this device and every other one shown, by when
 * something last happened in them, each with its project. With a tag picked, those that have it.
 */
const props = defineProps<{ now: number }>()
const ui = useUiStore()
const devices = useDevicesStore()

const PAGE = 50
const limit = ref(PAGE)
watch(
  () => ui.sidebarTag,
  () => (limit.value = PAGE),
)

const rows = computed(() => {
  const tag = ui.sidebarTag
  const sources = [{ id: null, name: undefined }, ...devices.devices.filter((d) => d.state === 'ready').map((d) => ({ id: d.id, name: d.name }))]
  return sources
    .flatMap(({ id, name }) => {
      const projects = useProjectsStore(id)
      const metas = useSessionsStore(id).metas.filter((meta) => !meta.archived && projects.get(meta.projectId) && (tag === null || hasTag(meta.tags, tag)))
      const teams = helpersByChat(metas)
      const helping = new Set([...teams.values()].flat())
      return metas
        .filter((meta) => !helping.has(meta))
        .map((meta) => {
          const helpers = teams.get(meta.id)
          return {
            key: chatKey(id, meta.id),
            device: id,
            deviceName: name,
            meta,
            helpers,
            // A team is as recent as the latest of its chats.
            updatedAt: Math.max(meta.updatedAt, ...(helpers ?? []).map((h) => h.updatedAt)),
            place: projects.get(meta.projectId)?.name,
          }
        })
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
})
const groups = computed(() => groupByTime(rows.value.slice(0, limit.value), props.now))

// A chat to show further down than the list goes so far (Sidebar waits for its row).
watch(
  () => ui.sidebarReveal,
  (request) => {
    const index = request ? rows.value.findIndex((row) => row.device === request.device && (row.meta.id === request.id || row.helpers?.some((h) => h.id === request.id))) : -1
    if (index >= limit.value) limit.value = index + PAGE
  },
  { immediate: true },
)
</script>

<template>
  <section v-for="group in groups" :key="group.span" data-list-group class="pb-1" :aria-label="group.span">
    <h3 class="truncate px-2 pt-2.5 pb-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase">{{ group.span }}</h3>
    <div class="flex flex-col gap-px">
      <DeviceScope v-for="row in group.rows" :key="row.key" :device="row.device">
        <SidebarTeam :meta="row.meta" :helpers="row.helpers" :now="now" :place="row.place" :device-name="row.deviceName" />
      </DeviceScope>
    </div>
  </section>
  <button
    v-if="rows.length > limit"
    type="button"
    data-list-row
    class="w-full rounded-lg py-1 pr-2 pl-7 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground"
    @click="limit += PAGE"
  >
    {{ rows.length - limit }} weitere
  </button>
  <p v-if="!rows.length" class="px-2 py-3 text-xs text-muted-foreground">{{ ui.sidebarTag === null ? 'Noch keine Chats' : 'Kein Chat mit diesem Schlagwort' }}</p>
</template>
