<script setup lang="ts">
import { FolderGit2Icon, FolderOpenIcon, PlusIcon } from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
import type { Project } from '@shared/types'
import MenuAt from '@/components/common/MenuAt.vue'
import { Button } from '@/components/ui/button'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { useSessionDrag } from '@/composables/useSessionDrag'
import { useSidebarFold } from '@/composables/useSidebarFold'
import { attempt } from '@/lib/errors'
import { chatsIn, type FolderNode } from '@/lib/session-tree'
import { cn } from '@/lib/utils'
import { useDevice } from '@/stores/device'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import SidebarFoldIcon from './SidebarFoldIcon.vue'
import SidebarGroupState from './SidebarGroupState.vue'
import SidebarTeam from './SidebarTeam.vue'

/** A folder in a project that chats work in, with the folders below it and its own chats. */
const props = defineProps<{ node: FolderNode; project: Project; now: number; limit: number }>()
const sessions = useSessionsStore()
const ui = useUiStore()
const drag = useSessionDrag()
/** A folder of another device: Explorer and the worktree dialog work on this device's folders. */
const device = useDevice()

/** Where the right-click was; from then on the row has its menu. */
const menuAt = shallowRef<{ x: number; y: number } | null>(null)
const fold = useSidebarFold()
const open = computed(() => fold.isOpen('folder', props.node.id, ui.openFolders.has(props.node.id)))
const toggle = () => fold.toggle('folder', props.node.id, () => ui.toggleFolder(props.node.id))
const showAll = ref(false)
const shown = computed(() => (showAll.value ? props.node.sessions : props.node.sessions.slice(0, props.limit)))
// A chat the sidebar is to show (ui.sidebarReveal) behind „N weitere“: all of them then. Also when the
// folder only just opened for it.
watch(
  () => ui.sidebarReveal,
  (reveal) => {
    if (reveal?.device === device && props.node.sessions.findIndex((m) => m.id === reveal.id || props.node.helpers.get(m.id)?.some((h) => h.id === reveal.id)) >= props.limit) showAll.value = true
  },
  { immediate: true },
)

const openFolder = () => void window.api.app.openPath(props.node.path)

async function newChat(): Promise<void> {
  const meta = await attempt(() => sessions.create({ projectId: props.project.id, cwd: props.node.path }), 'Neuer Chat ging nicht')
  if (meta) {
    ui.toggleFolder(props.node.id, true)
    ui.view = 'chat'
  }
}
</script>

<template>
  <!-- A chat dropped on the folder or what is in it works in this folder (see Sidebar). -->
  <div :data-drop-folder="node.path" data-list-group :class="cn('flex flex-col gap-px rounded-lg', drag?.isTarget(project.id, node.path) && 'bg-primary/10 ring-1 ring-primary/50')">
    <div
      class="group/folder group/fold pointer-events-auto flex items-center rounded-lg hover:bg-sidebar-accent/60"
      @contextmenu.prevent="menuAt = { x: $event.clientX, y: $event.clientY }"
    >
      <button
        type="button"
        data-list-row
        class="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left text-2sm text-muted-foreground hover:text-foreground"
        v-tooltip="node.worktree ? `Worktree · ${node.path}` : node.path"
        :aria-expanded="open"
        @click="toggle"
      >
        <SidebarFoldIcon :open="open" :icon="node.worktree ? FolderGit2Icon : undefined" />
        <span class="truncate">{{ node.name }}</span>
        <span class="ml-auto flex shrink-0 items-center gap-1.5 pl-1">
          <SidebarGroupState v-if="!open" :chats="chatsIn(node)" />
          <span class="text-2xs tabular-nums group-hover/folder:hidden">{{ node.count }}</span>
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon-xs"
        class="mr-1 hidden group-hover/folder:inline-flex focus-visible:inline-flex"
        :aria-label="`Neuer Chat in ${node.name}`" v-tooltip="`Neuer Chat in ${node.name}`"
        @click="newChat"
      >
        <PlusIcon />
      </Button>
    </div>
    <MenuAt v-if="menuAt" :at="menuAt" class="w-56">
      <ContextMenuItem @select="newChat"><PlusIcon /> Neuer Chat hier</ContextMenuItem>
      <template v-if="!device">
        <ContextMenuItem @select="ui.worktreeRequest = { projectId: project.id, folder: node.path }">
          <FolderGit2Icon /> Neuer Chat in Worktree …
        </ContextMenuItem>
        <ContextMenuItem @select="openFolder"><FolderOpenIcon /> Ordner öffnen</ContextMenuItem>
      </template>
    </MenuAt>

    <div v-if="open" class="flex flex-col gap-px pl-3">
      <SidebarFolder v-for="folder in node.folders" :key="folder.id" :node="folder" :project="project" :now="now" :limit="limit" />
      <SidebarTeam v-for="meta in shown" :key="meta.id" :meta="meta" :helpers="node.helpers.get(meta.id)" :now="now" />
      <button
        v-if="node.sessions.length > limit"
        type="button"
        data-list-row
        class="rounded-lg py-1 pr-2 pl-7 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground"
        @click="showAll = !showAll"
      >
        {{ showAll ? 'Weniger anzeigen' : `${node.sessions.length - limit} weitere` }}
      </button>
    </div>
  </div>
</template>
