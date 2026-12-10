<script setup lang="ts">
import { ChevronRightIcon, FolderIcon, FolderOpenIcon, FolderPlusIcon, PlusIcon } from '@lucide/vue'
import { computed } from 'vue'
import { subfolderSegments } from '@shared/folders'
import { projectsOf, type ProjectGroupNode } from '@shared/project-tree'
import type { SessionMeta } from '@shared/types'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useSidebarFold } from '@/composables/useSidebarFold'
import { attempt } from '@/lib/errors'
import type { NestedEntry } from '@/lib/session-tree'
import { cn } from '@/lib/utils'
import { useDevice } from '@/stores/device'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import SidebarGroupState from './SidebarGroupState.vue'

/**
 * A folder without a project of its own between a separator's folder (or a project's) and projects in
 * it, as „Produkte“ for `FlowTech\Produkte\app` (shared/project-tree.ts): it folds them away, and
 * folded shows how many chats they have and what they do. It has no chats itself: a new chat asks into
 * which of its projects, or makes a project for a folder in it.
 */
const props = defineProps<{ node: ProjectGroupNode<NestedEntry>; sectionId: string; subtree: { count: number; chats: readonly SessionMeta[] } }>()
const projects = useProjectsStore()
const sessions = useSessionsStore()
const ui = useUiStore()
/** Another device's: its folders can't be picked or opened from here. */
const device = useDevice()

const fold = useSidebarFold()
/** Saved per device and folder; open until folded. */
const savedKey = computed(() => `${device ?? ''}\n${props.node.key}`)
const open = computed(() => fold.isOpen('group', props.node.key, !ui.closedGroups.has(savedKey.value)))
const toggle = () => fold.toggle('group', props.node.key, () => ui.toggleGroup(savedKey.value))

/** Its projects, where a new chat can go, with where each lies in it. */
const inside = computed(() =>
  projectsOf(props.node).map((item) => ({ project: item.entry.project, where: subfolderSegments(item.entry.project.path, props.node.path).join('\\') })),
)

async function newChat(projectId: string): Promise<void> {
  const meta = await attempt(() => sessions.create({ projectId }), 'Neuer Chat ging nicht')
  if (meta) ui.view = 'chat'
}

/** A project for a folder in the group, which the user picks, with a new chat in it. */
async function projectHere(): Promise<void> {
  const path = await window.api.app.pickDirectory(props.node.path)
  if (!path) return
  const project = await attempt(() => projects.create({ path, sectionId: props.sectionId }), 'Projekt ließ sich nicht anlegen')
  if (project) await newChat(project.id)
}

const openFolder = () => void window.api.app.openPath(props.node.path)
</script>

<template>
  <div data-list-group class="flex flex-col">
    <ContextMenu>
      <ContextMenuTrigger as-child>
        <div data-drag-row draggable="true" class="group/pgroup flex items-center rounded-lg hover:bg-sidebar-accent/60">
          <button
            type="button"
            data-list-row
            :aria-expanded="open"
            class="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left text-[0.85rem] text-muted-foreground hover:text-foreground"
            :title="node.path"
            @click="toggle"
          >
            <ChevronRightIcon :class="cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')" />
            <component :is="open ? FolderOpenIcon : FolderIcon" class="size-3.5 shrink-0" />
            <span class="truncate">{{ node.name }}</span>
            <SidebarGroupState v-if="!open" :chats="subtree.chats" class="ml-auto" />
          </button>
          <!-- Folded, the number of chats below; on hover in its place the button for a new one. -->
          <span class="relative mr-1 flex size-6 shrink-0 items-center justify-center">
            <span v-if="!open && subtree.count" class="text-[0.7rem] text-muted-foreground tabular-nums transition-opacity group-hover/pgroup:opacity-0">
              {{ subtree.count }}
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  class="absolute inset-0 opacity-0 group-hover/pgroup:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                  :aria-label="`Neuer Chat in ${node.name}`"
                >
                  <PlusIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" class="w-60">
                <DropdownMenuLabel class="text-xs text-muted-foreground">Neuer Chat in</DropdownMenuLabel>
                <DropdownMenuItem v-for="item in inside" :key="item.project.id" @select="newChat(item.project.id)">
                  <span class="truncate">{{ item.project.name }}</span>
                  <span v-if="item.where !== item.project.name" class="ml-auto truncate pl-2 text-xs text-muted-foreground">{{ item.where }}</span>
                </DropdownMenuItem>
                <template v-if="!device">
                  <DropdownMenuSeparator />
                  <DropdownMenuItem @select="projectHere"><FolderPlusIcon /> Projekt für Unterordner …</DropdownMenuItem>
                </template>
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent class="w-60">
        <ContextMenuLabel class="text-xs text-muted-foreground">Neuer Chat in</ContextMenuLabel>
        <ContextMenuItem v-for="item in inside" :key="item.project.id" @select="newChat(item.project.id)">
          <PlusIcon /> <span class="truncate">{{ item.project.name }}</span>
        </ContextMenuItem>
        <template v-if="!device">
          <ContextMenuSeparator />
          <ContextMenuItem @select="projectHere"><FolderPlusIcon /> Projekt für Unterordner …</ContextMenuItem>
          <ContextMenuItem @select="openFolder"><FolderOpenIcon /> Ordner öffnen</ContextMenuItem>
        </template>
      </ContextMenuContent>
    </ContextMenu>

    <div v-if="open" class="flex flex-col gap-px pl-5">
      <slot />
    </div>
  </div>
</template>
