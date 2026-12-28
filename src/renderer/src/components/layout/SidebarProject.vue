<script setup lang="ts">
import {
  ArrowRightIcon,
  BrushCleaningIcon,
  CircleStopIcon,
  FolderGit2Icon,
  FolderInputIcon,
  FolderOpenIcon,
  FolderTreeIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ScrollTextIcon,
  SquareTerminalIcon,
  Trash2Icon,
} from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
import { inFolder } from '@shared/folders'
import { moveBlock } from '@shared/project-tree'
import { isSectionRoot, layoutOf, moveProject, sectionIdOf } from '@shared/sections'
import { startCommandLabel } from '@shared/start-commands'
import type { SessionMeta, StartCommand } from '@shared/types'
import MenuAt from '@/components/common/MenuAt.vue'
import { Button } from '@/components/ui/button'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@/components/ui/context-menu'
import { report } from '@/composables/useChatRemoval'
import { claudeManagerInstalled } from '@/composables/useClaudeManager'
import { useSessionDrag } from '@/composables/useSessionDrag'
import { useSidebarFold } from '@/composables/useSidebarFold'
import { worktreeNote } from '@/lib/chat-cleanup'
import { attempt } from '@/lib/errors'
import { chatsIn, type ProjectEntry } from '@/lib/session-tree'
import { cn } from '@/lib/utils'
import { useDevice } from '@/stores/device'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useStartCommandsStore } from '@/stores/start-commands'
import { useUiStore } from '@/stores/ui'
import SidebarFolder from './SidebarFolder.vue'
import SidebarFoldIcon from './SidebarFoldIcon.vue'
import SidebarGroupState from './SidebarGroupState.vue'
import SidebarTeam from './SidebarTeam.vue'

/**
 * A project in the sidebar with its chats, in the folders they work in, and its subprojects below them
 * (the slot, SidebarProjectNode). `bare`: the chats only, for the project of a separator's own folder,
 * which the separator's heading stands for. `subtree`: the chats of it and its subprojects, which it
 * shows while folded.
 */
const props = defineProps<{ entry: ProjectEntry; now: number; bare?: boolean; draggable?: boolean; subtree?: { count: number; chats: readonly SessionMeta[] } }>()
const projects = useProjectsStore()
const sessions = useSessionsStore()
const settings = useSettingsStore()
const ui = useUiStore()
const startCommands = useStartCommandsStore()
const drag = useSessionDrag()
/** A project of another device: what works on this device's folders, dialogs and commands isn't offered. */
const device = useDevice()

const LIMIT = 8
const showAll = ref(false)
const project = computed(() => props.entry.project)
/** Where the right-click was; from then on the row has its menu. */
const menuAt = shallowRef<{ x: number; y: number } | null>(null)
const fold = useSidebarFold()
const open = computed(() => props.bare || fold.isOpen('project', project.value.id, !project.value.collapsed))
const toggle = () =>
  fold.toggle('project', project.value.id, () => void attempt(() => projects.update(project.value.id, { collapsed: !project.value.collapsed })))
const shown = computed(() => (showAll.value ? props.entry.tree.sessions : props.entry.tree.sessions.slice(0, LIMIT)))
/** Folded, the chats of its subprojects count too: their state shows on its row. */
const count = computed(() => (open.value ? props.entry.count : (props.subtree?.count ?? props.entry.count)))
const foldedChats = computed(() => props.subtree?.chats ?? chatsIn(props.entry.tree))
// A chat the sidebar is to show (ui.sidebarReveal) behind „N weitere“: all of them then. Also when the
// project only just came into sight for it, its separator opened.
watch(
  () => ui.sidebarReveal,
  (reveal) => {
    if (reveal?.device === device && props.entry.tree.sessions.findIndex((m) => m.id === reveal.id || props.entry.tree.helpers.get(m.id)?.some((h) => h.id === reveal.id)) >= LIMIT) showAll.value = true
  },
  { immediate: true },
)
const otherSections = computed(() => projects.sections.filter((s) => s.id !== sectionIdOf(project.value, projects.sections)))
/** A separator for its folder makes sense once, and not for the project a separator stands for already. */
const canBecomeSection = computed(() => !projects.sections.some((s) => isSectionRoot(project.value, s)))
// Start commands run on this device, for its own projects.
const commands = computed(() => (device ? [] : startCommands.commandsOf(project.value.id)))
/** „dev läuft“: start commands keep running while other projects' chats are on screen. */
const runningText = computed(() => (device ? '' : startCommands.runningText(project.value.id)))

function toggleCommand(command: StartCommand): void {
  if (startCommands.isRunning(project.value.id, command.id)) void startCommands.stop(project.value.id, command.id)
  else void startCommands.start(project.value.id, command.id)
}

async function newChat(cwd?: string): Promise<void> {
  const meta = await attempt(() => sessions.create({ projectId: project.value.id, cwd }), 'Neuer Chat ging nicht')
  if (meta) ui.view = 'chat'
}

/** A new chat in a folder of the project, which the user picks. */
async function newChatInFolder(): Promise<void> {
  const path = await window.api.app.pickDirectory(project.value.path)
  if (path) await newChat(path)
}

async function rename(): Promise<void> {
  const name = await ui.ask({ title: 'Projekt umbenennen', input: { value: project.value.name }, confirmText: 'Umbenennen' })
  if (name && name !== project.value.name) await attempt(() => projects.update(project.value.id, { name }))
}

async function remove(): Promise<void> {
  // Archived ones too: they go with the project.
  const own = sessions.metas.filter((m) => m.projectId === project.value.id)
  const count = own.length
  const chats = count === 1 ? 'Sein Chat wird' : `Seine ${count} Chats werden`
  const cli = settings.settings.chat.deleteCliConversations ? `, ${count === 1 ? 'seine Unterhaltung' : 'ihre Unterhaltungen'} der CLIs ${count === 1 ? 'kommt' : 'kommen'} in den Papierkorb` : ''
  const worktrees = worktreeNote(own.filter((m) => m.worktree).length)
  if (
    !(await ui.confirm({
      title: `Projekt „${project.value.name}“ entfernen?`,
      description: `${count ? `${chats} gelöscht${cli}. ` : ''}Der Ordner auf der Festplatte bleibt.${worktrees ? ` ${worktrees}` : ''}`,
      confirmText: 'Entfernen',
      destructive: true,
    }))
  )
    return
  const result = await attempt(() => projects.remove(project.value.id), 'Entfernen fehlgeschlagen')
  if (!result) return
  sessions.forget(result.removed)
  report(result, !device)
  if (!sessions.activeId && ui.view === 'chat') ui.view = 'home'
}

function moveTo(sectionId: string): void {
  const layout = layoutOf(projects.projects, projects.sections)
  if (!settings.settings.appearance.nestProjects) {
    void attempt(() => projects.arrange(moveProject(layout, project.value.id, sectionId, null)), 'Verschieben ging nicht')
    return
  }
  // Nested, its subprojects (those of its separator in its folder) come along, at the end there.
  const own = sectionIdOf(project.value, projects.sections)
  const block = [
    project.value.id,
    ...projects.projects.filter((p) => p.id !== project.value.id && sectionIdOf(p, projects.sections) === own && inFolder(p.path, project.value.path)).map((p) => p.id),
  ]
  const next = layout.map((entry) => {
    if (entry.id === sectionId) return { id: entry.id, projects: moveBlock(entry.projects, block, { after: entry.projects }) }
    return { id: entry.id, projects: entry.projects.filter((id) => !block.includes(id)) }
  })
  void attempt(() => projects.arrange(next), 'Verschieben ging nicht')
}

async function toSection(): Promise<void> {
  const claudeManager = await claudeManagerInstalled()
  if (
    !(await ui.confirm({
      title: `„${project.value.name}“ zum Trenner machen?`,
      description: `Der Ordner wird ein Trenner${claudeManager ? ' wie die Workspaces im Claude Manager' : ''}: Seine Unterordner mit Chats werden Projekte darunter, die Chats im Ordner selbst stehen direkt unter dem Trenner. Jeder Chat arbeitet weiter im selben Ordner.`,
      confirmText: 'Zum Trenner machen',
    }))
  )
    return
  await attempt(() => projects.toSection(project.value.id), 'Umwandeln ging nicht')
}

const openFolder = () => void window.api.app.openPath(project.value.path)
</script>

<template>
  <!-- A chat dropped anywhere on the project goes to its own folder (see Sidebar); bare, the separator's heading lights up for it. -->
  <div
    :data-drop-project="project.id"
    :data-list-group="bare ? undefined : ''"
    :class="cn('flex flex-col rounded-lg', !bare && drag?.isTarget(project.id) && 'bg-primary/10 ring-1 ring-primary/50')"
  >
    <div
      v-if="!bare"
      data-drag-row
      class="group/project group/fold pointer-events-auto flex items-center rounded-lg hover:bg-sidebar-accent/60"
      :draggable="draggable"
      @contextmenu.prevent="menuAt = { x: $event.clientX, y: $event.clientY }"
    >
      <button
        type="button"
        data-list-row
        :aria-expanded="open"
        class="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left text-2sm"
        v-tooltip="project.path"
        @click="toggle"
        @keydown.f2.exact.prevent="rename"
      >
        <SidebarFoldIcon :open="open" />
        <span class="truncate font-medium">{{ project.name }}</span>
        <SquareTerminalIcon v-if="runningText" v-tooltip="`Startbefehle: ${runningText}`" class="size-3 shrink-0 text-(--tool-run)" />
        <SidebarGroupState v-if="!open" :chats="foldedChats" class="ml-auto" />
      </button>
      <!-- The number of chats, and on hover in its place the button for a new one. -->
      <span class="relative mr-1 flex size-6 shrink-0 items-center justify-center">
        <span v-if="count" class="text-2xs text-muted-foreground tabular-nums transition-opacity group-hover/project:opacity-0">
          {{ count }}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          class="absolute inset-0 opacity-0 group-hover/project:opacity-100 focus-visible:opacity-100"
          :aria-label="`Neuer Chat in ${project.name}`" v-tooltip="`Neuer Chat in ${project.name}`"
          @click="newChat()"
        >
          <PlusIcon />
        </Button>
      </span>
    </div>
    <MenuAt v-if="menuAt && !bare" :at="menuAt" class="w-60">
      <ContextMenuItem @select="newChat()"><PlusIcon /> Neuer Chat</ContextMenuItem>
      <template v-if="!device">
        <ContextMenuItem @select="newChatInFolder"><FolderInputIcon /> Neuer Chat in Unterordner …</ContextMenuItem>
        <ContextMenuItem @select="ui.worktreeRequest = { projectId: project.id, folder: project.path }">
          <FolderGit2Icon /> Neuer Chat in Worktree …
        </ContextMenuItem>
        <ContextMenuItem @select="openFolder"><FolderOpenIcon /> Ordner öffnen</ContextMenuItem>
      </template>
      <ContextMenuItem @select="rename"><PencilIcon /> Umbenennen</ContextMenuItem>
      <ContextMenuItem v-if="!device" @select="ui.promptTarget = { kind: 'project', id: project.id }"><ScrollTextIcon /> Prompt …</ContextMenuItem>
      <ContextMenuSub v-if="commands.length && !device">
        <ContextMenuSubTrigger><SquareTerminalIcon /> Startbefehle</ContextMenuSubTrigger>
        <ContextMenuSubContent class="w-56">
          <ContextMenuItem v-for="c in commands" :key="c.id" @select="toggleCommand(c)">
            <template v-if="startCommands.isRunning(project.id, c.id)">
              <CircleStopIcon /> <span class="truncate">„{{ startCommandLabel(c) }}“ beenden</span>
            </template>
            <template v-else>
              <PlayIcon /> <span class="truncate">„{{ startCommandLabel(c) }}“ starten</span>
            </template>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem @select="ui.startCommandsProject = project.id"><PencilIcon /> Bearbeiten …</ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuItem v-else-if="!device" @select="ui.startCommandsProject = project.id"><SquareTerminalIcon /> Startbefehle …</ContextMenuItem>
      <ContextMenuSub v-if="otherSections.length">
        <ContextMenuSubTrigger><ArrowRightIcon /> Verschieben nach</ContextMenuSubTrigger>
        <ContextMenuSubContent class="w-48">
          <ContextMenuItem v-for="section in otherSections" :key="section.id" @select="moveTo(section.id)">{{ section.name }}</ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuItem v-if="canBecomeSection && !device" @select="toSection"><FolderTreeIcon /> Zum Trenner machen …</ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem v-if="!device" @select="ui.cleanupProject = project.id"><BrushCleaningIcon /> Chats aufräumen …</ContextMenuItem>
      <ContextMenuItem variant="destructive" @select="remove"><Trash2Icon /> Aus Nexa entfernen</ContextMenuItem>
    </MenuAt>

    <!-- Open, a little room below its chats: where the next project begins shows without a line. -->
    <div v-if="open" :class="cn('flex flex-col gap-px', !bare && 'pb-1.5 pl-3')">
      <SidebarFolder v-for="folder in entry.tree.folders" :key="folder.id" :node="folder" :project="project" :now="now" :limit="LIMIT" />
      <SidebarTeam v-for="meta in shown" :key="meta.id" :meta="meta" :helpers="entry.tree.helpers.get(meta.id)" :now="now" />
      <button
        v-if="entry.tree.sessions.length > LIMIT"
        type="button"
        data-list-row
        class="rounded-lg py-1 pr-2 pl-7 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground"
        @click="showAll = !showAll"
      >
        {{ showAll ? 'Weniger anzeigen' : `${entry.tree.sessions.length - LIMIT} weitere` }}
      </button>
      <p v-if="!bare && !entry.count && !subtree" class="py-1 pr-2 pl-7 text-xs text-muted-foreground">Noch keine Chats</p>
      <slot />
    </div>
  </div>
</template>
