<script setup lang="ts">
import { ChevronRightIcon, FolderOpenIcon, FolderPlusIcon, PencilIcon, PlusIcon, ScrollTextIcon, SquareTerminalIcon, Trash2Icon } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { folderKey } from '@shared/folders'
import { findNode, moveBlock, nestProjects, projectsOf, type ProjectTreeNode } from '@shared/project-tree'
import { DEFAULT_SECTION_ID, isSectionRoot, layoutOf, moveProject, moveSection, sectionIdOf } from '@shared/sections'
import { hasTag } from '@shared/session-tags'
import type { Project, ProjectSection, SessionMeta } from '@shared/types'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useChatActions } from '@/composables/useChatActions'
import { provideProjectNodeDrag } from '@/composables/useProjectNodeDrag'
import { provideSessionDrag } from '@/composables/useSessionDrag'
import { useSidebarFold } from '@/composables/useSidebarFold'
import { isLive } from '@/lib/chat-state'
import { attempt } from '@/lib/errors'
import { keepSet } from '@/lib/kept-identity'
import { chatsIn, foldersOf, isQuiet, nestEntries, projectEntries, projectTree, withoutQuiet, type CachedEntry, type ProjectEntry, type ProjectNode } from '@/lib/session-tree'
import { cn } from '@/lib/utils'
import { useDevice } from '@/stores/device'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import SidebarGroupState from './SidebarGroupState.vue'
import SidebarProject from './SidebarProject.vue'
import SidebarProjectNode from './SidebarProjectNode.vue'

/**
 * The projects of a device with their chats, as in Claude, under separators like the workspaces of the
 * Claude Manager: the separators with their projects in the order the user dragged them into, every
 * project with its sessions (pinned first, then the latest) and their state at a glance. This device's
 * in the sidebar, and below it the same for every other one it controls. The pinned chats of all of
 * them show together above (SidebarPinned).
 */
const props = defineProps<{ now: number }>()
const projects = useProjectsStore()
const sessions = useSessionsStore()
const settings = useSettingsStore()
const ui = useUiStore()
const chat = useChatActions()
/** Another device's: what picks or opens this device's folders, and its prompts and commands, isn't offered. */
const device = useDevice()

interface SectionGroup {
  section: ProjectSection
  /** The project of the separator's own folder: its chats show right below the heading. */
  root: ProjectEntry | null
  projects: ProjectEntry[]
  /** With „Projekte nach Ordnern verschachteln“: `projects` as the tree of their folders, else null. */
  tree: ProjectNode[] | null
  /** The chats under the separator. */
  count: number
  /** Them, for what they do while it is folded. */
  chats: SessionMeta[]
  /** The projects without new chats folded away below the others; `projects` and `tree` are without them. */
  quiet: number
}

/**
 * Only the chats that run (the switch above the projects) or that have the tag picked beside it: the
 * same tree without the others.
 */
const liveOnly = computed(() => ui.sidebarFilter === 'live')
const filtered = computed(() => liveOnly.value || ui.sidebarTag !== null)
const shows = (meta: SessionMeta) => (!liveOnly.value || isLive(sessions.runtime(meta.id))) && (ui.sidebarTag === null || hasTag(meta.tags, ui.sidebarTag))

/** „Projekte nach Ordnern verschachteln“: a project in another's folder stands below it. */
const nested = computed(() => settings.settings.appearance.nestProjects)

const fold = useSidebarFold()
const sectionOpen = (section: ProjectSection) => fold.isOpen('section', section.id, !section.collapsed)
const toggleSection = (section: ProjectSection) =>
  fold.toggle('section', section.id, () => void attempt(() => projects.updateSection(section.id, { collapsed: !section.collapsed })))

const entryCache = new Map<string, CachedEntry>()
/** Every separator with its projects and their chats, in the folders they work in (lib/session-tree.ts). */
const allGroups = computed<SectionGroup[]>(() => {
  const entries = projectEntries(projects.projects, sessions.metas, filtered.value ? shows : null, entryCache)
    // Filtered, a project without a chat the filter leaves is left out, as the other chats are.
    .filter((e) => !filtered.value || e.count)
  const all = projects.sections.map((section): SectionGroup => {
    const own = entries.filter((e) => sectionIdOf(e.project, projects.sections) === section.id)
    const root = own.find((e) => isSectionRoot(e.project, section)) ?? null
    const rest = own.filter((e) => e !== root)
    return {
      section,
      root,
      projects: rest,
      tree: nested.value ? nestEntries(rest, section.path ?? null) : null,
      count: own.reduce((sum, e) => sum + e.count, 0),
      chats: own.flatMap((e) => chatsIn(e.tree)),
      quiet: 0,
    }
  })
  return filtered.value ? all.filter((g) => g.count) : all
})

// Projects nothing happened in for long fold away under each separator, behind a line that brings them
// back where they were. Not one whose chat does something, nor one a chat was opened in since the start.
const awakeKey = (projectId: string) => `${device ?? ''}\n${projectId}`
const quietKey = (section: ProjectSection) => `${device ?? ''}\n${section.id}`
/** The same set as long as the same ones are in it: the clock ticks, the tree doesn't change with it. */
const quietProjects = computed<Set<string>>((old) => {
  const entries = filtered.value ? [] : allGroups.value.flatMap((g) => g.projects)
  const quiet = entries.filter(
    (e) => !ui.awakeProjects.has(awakeKey(e.project.id)) && isQuiet(e, props.now) && !chatsIn(e.tree).some((m) => chat.state(m.id)),
  )
  return keepSet(old, new Set(quiet.map((e) => e.project.id)))
})
/** As they show; `quiet` counts those of a separator also while they are opened, for the line that folds them again. */
const groups = computed<SectionGroup[]>(() =>
  allGroups.value.map((group) => {
    const isAway = (e: ProjectEntry) => quietProjects.value.has(e.project.id)
    const flat = withoutQuiet(group.projects, isAway, !!group.root)
    const tree = group.tree && withoutQuiet(group.tree, (node) => projectsOf(node).every((item) => isAway(item.entry)), !!group.root)
    const quiet = tree ? tree.quiet.reduce((sum, node) => sum + projectsOf(node).length, 0) : flat.quiet.length
    if (!quiet) return group
    if (ui.quietShown.has(quietKey(group.section))) return { ...group, quiet }
    return { ...group, quiet, projects: flat.shown, tree: tree ? tree.shown : null }
  }),
)

// The folders of the chat on screen open, so it shows where it is (also when opened from elsewhere).
watch(
  () => sessions.active,
  (meta) => {
    if (meta) ui.wakeProject(awakeKey(meta.projectId))
    const project = meta?.cwd ? projects.get(meta.projectId) : undefined
    if (!meta || !project) return
    for (const id of foldersOf(projectTree(project.id, project.path, sessions.byProject(project.id)), meta.id)) ui.toggleFolder(id, true)
  },
  { immediate: true },
)

/** The folder a separator stands for, as the Claude Manager shows a workspace: where it lies. */
function parentOf(section: ProjectSection): string | null {
  return section.path ? section.path.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '') || null : null
}

async function addProject(section: ProjectSection): Promise<void> {
  const path = await window.api.app.pickDirectory(section.path ?? (settings.settings.defaults.projectsFolder || undefined))
  if (!path) return
  const project = await attempt(() => projects.create({ path, sectionId: section.id }), 'Projekt ließ sich nicht anlegen')
  if (project) chat.newChat(project.id)
}

/** A chat in the separator's own folder, whose project comes about with it. */
async function newChatInSection(section: ProjectSection): Promise<void> {
  if (!section.path) return
  const root = projects.projects.find((p) => isSectionRoot(p, section))
  const meta = await attempt(async () => {
    const project = root ?? (await projects.create({ path: section.path!, sectionId: section.id }))
    return sessions.create({ projectId: project.id })
  }, 'Neuer Chat ging nicht')
  if (meta) ui.view = 'chat'
}

async function newSection(after?: ProjectSection): Promise<void> {
  const name = await ui.ask({ title: 'Neuer Trenner', input: { placeholder: 'Name, z. B. Kunden' }, confirmText: 'Anlegen' })
  if (name) await attempt(() => projects.createSection({ name, after: after?.id }), 'Trenner ließ sich nicht anlegen')
}

async function renameSection(section: ProjectSection): Promise<void> {
  const name = await ui.ask({ title: 'Trenner umbenennen', input: { value: section.name }, confirmText: 'Umbenennen' })
  if (name && name !== section.name) await attempt(() => projects.updateSection(section.id, { name }))
}

async function removeSection(section: ProjectSection): Promise<void> {
  const count = projects.projects.filter((p) => sectionIdOf(p, projects.sections) === section.id).length
  const fallback = projects.sections.find((s) => s.id === DEFAULT_SECTION_ID)?.name ?? 'Projekte'
  if (
    !(await ui.confirm({
      title: `Trenner „${section.name}“ entfernen?`,
      description: count ? `Seine Projekte kommen unter „${fallback}“, ihre Chats bleiben.` : undefined,
      confirmText: 'Entfernen',
      destructive: true,
    }))
  )
    return
  await attempt(() => projects.removeSection(section.id), 'Entfernen fehlgeschlagen')
}

const openFolder = (path: string) => void window.api.app.openPath(path)

// Drag and drop ------------------------------------------------------------------------------
// Projects move within and between separators, separators among themselves. The line shows where.
// A chat moves into another project or a folder in it, which lights up. Each device's tree has its
// own: chats and projects stay on their device.

const sessionDrag = provideSessionDrag()

// Nested, a node of the tree (a project with its subprojects, a group) moves instead of a project: `id`
// its key, `parent` the node it stands in (null: the separator).
type Drag = { kind: 'project' | 'section'; id: string } | { kind: 'node'; id: string; section: string; parent: string | null }
type Drop =
  | { kind: 'project'; section: string; before: string | null }
  | { kind: 'section'; before: string | null }
  | { kind: 'node'; section: string; parent: string | null; before: string | null }

const drag = ref<Drag | null>(null)
const drop = ref<Drop | null>(null)
const root = ref<HTMLElement | null>(null)

function startDrag(event: DragEvent, kind: 'project' | 'section', id: string): void {
  if (!event.dataTransfer) return
  // A project moves by its row only, not by a chat or folder below it.
  if (kind === 'project' && !(event.target as HTMLElement).closest?.('[data-drag-row]')) return
  drag.value = { kind, id }
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', id)
}

function endDrag(): void {
  drag.value = null
  drop.value = null
}

/** Accepts the drop here; a target that would change nothing (`same`, or before itself) shows no line. */
function target(event: DragEvent, next: Drop, same = false): void {
  event.preventDefault()
  event.stopPropagation()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  drop.value = same || next.before === drag.value?.id ? null : next
}

/**
 * Where a node may go: among the nodes beside it, or to the top level of another separator. Its
 * folder says where it stands in its own separator; one put elsewhere would not show there.
 */
function nodeFits(moving: Drag & { kind: 'node' }, section: string, parent: string | null): boolean {
  return section === moving.section ? parent === moving.parent : parent === null
}

/** The whole tree of a separator, also what a filter hides: what a node takes along and where it goes. */
function fullTree(sectionId: string): ProjectTreeNode<Project>[] {
  const section = projects.sections.find((s) => s.id === sectionId)
  if (!section) return []
  const own = projects.projects.filter((p) => sectionIdOf(p, projects.sections) === sectionId && !isSectionRoot(p, section))
  return nestProjects(own, section.path ?? null)
}

provideProjectNodeDrag({
  start(event, section, key, parent) {
    // By its own row only: not by a chat, a folder or a subnode below it, whose own node moves then.
    const row = (event.target as HTMLElement).closest?.('[data-drag-row]')
    if (!event.dataTransfer || !row || row.closest('[data-project-node]') !== event.currentTarget) return
    event.stopPropagation()
    drag.value = { kind: 'node', id: key, section, parent }
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', key)
  },
  end: endDrag,
  over(event, section, parent, siblings, index) {
    const moving = drag.value
    // Not a level it fits in: the node around this one may be.
    if (moving?.kind !== 'node' || !nodeFits(moving, section, parent)) return
    const row = (event.currentTarget as HTMLElement).querySelector('[data-drag-row]') ?? (event.currentTarget as HTMLElement)
    const rect = row.getBoundingClientRect()
    const upper = event.clientY < rect.top + rect.height / 2
    const before = upper ? siblings[index]!.key : (siblings[index + 1]?.key ?? null)
    const own = siblings.findIndex((s) => s.key === moving.id)
    target(event, { kind: 'node', section, parent, before }, own >= 0 && before === (siblings[own + 1]?.key ?? null))
  },
  isDragging: (key) => drag.value?.kind === 'node' && drag.value.id === key,
  lineBefore: (section, parent, key) =>
    drop.value?.kind === 'node' && drop.value.section === section && drop.value.parent === parent && drop.value.before === key,
})

/** The order of the separators' projects after the node `moving` was dropped at `where`. */
function dropNode(moving: Drag & { kind: 'node' }, where: Drop & { kind: 'node' }) {
  const from = findNode(fullTree(moving.section), moving.id)
  if (!from) return null
  const block = projectsOf(from.node).map((p) => p.id)
  const tree = fullTree(where.section)
  const level = where.parent === null ? tree : (findNode(tree, where.parent)?.node.children ?? [])
  const anchor = where.before ? findNode(tree, where.before)?.node : undefined
  const ids = (nodes: readonly ProjectTreeNode<Project>[]) => nodes.flatMap((n) => projectsOf(n)).map((p) => p.id)
  const place = anchor ? { before: ids([anchor]) } : { after: ids(level) }
  return layoutOf(projects.projects, projects.sections).map((entry) => ({
    id: entry.id,
    projects: entry.id === where.section ? moveBlock(entry.projects, block, place) : entry.projects.filter((id) => !block.includes(id)),
  }))
}

/** Over a project: before it in its upper half, else after it. */
function overProject(event: DragEvent, group: SectionGroup, index: number): void {
  if (drag.value?.kind !== 'project') return
  const row = (event.currentTarget as HTMLElement).querySelector('[data-drag-row]') ?? (event.currentTarget as HTMLElement)
  const rect = row.getBoundingClientRect()
  const upper = event.clientY < rect.top + rect.height / 2
  const before = upper ? group.projects[index]!.project.id : (group.projects[index + 1]?.project.id ?? null)
  target(event, { kind: 'project', section: group.section.id, before })
}

/** Over a separator's heading or its own chats: first under it. */
function overTop(event: DragEvent, group: SectionGroup): void {
  const moving = drag.value
  if (moving?.kind === 'project') target(event, { kind: 'project', section: group.section.id, before: group.projects[0]?.project.id ?? null })
  else if (moving?.kind === 'node' && nodeFits(moving, group.section.id, null)) {
    const first = group.tree?.[0]?.key ?? null
    target(event, { kind: 'node', section: group.section.id, parent: null, before: first }, first === moving.id)
  }
}

/** Over a separator with a separator: before it in the upper half of its heading, else after it. */
function overSection(event: DragEvent, index: number): void {
  const group = groups.value[index]!
  if (drag.value?.kind === 'project') {
    // Somewhere under the separator but not on a project (an empty one, the gap at its end): last under it.
    target(event, { kind: 'project', section: group.section.id, before: null })
    return
  }
  if (drag.value?.kind === 'node') {
    const moving = drag.value
    if (nodeFits(moving, group.section.id, null)) target(event, { kind: 'node', section: group.section.id, parent: null, before: null }, group.tree?.at(-1)?.key === moving.id)
    return
  }
  if (drag.value?.kind !== 'section') return
  const head = (event.currentTarget as HTMLElement).querySelector('[data-section-head]')!.getBoundingClientRect()
  const upper = event.clientY < head.top + head.height / 2
  target(event, { kind: 'section', before: upper ? group.section.id : (groups.value[index + 1]?.section.id ?? null) })
}

function leave(event: DragEvent): void {
  if (root.value?.contains(event.relatedTarget as Node | null)) return
  drop.value = null
  sessionDrag.target.value = null
}

/**
 * A chat over a project (its row, its chats) goes to the project's own folder, over a folder in it
 * to that folder. Where it is already, it can't be dropped.
 */
function overChatTarget(event: DragEvent): void {
  const id = sessionDrag.dragging.value
  if (!id) return
  const at = event.target as HTMLElement
  const projectId = at.closest?.<HTMLElement>('[data-drop-project]')?.dataset.dropProject
  const cwd = at.closest?.<HTMLElement>('[data-drop-folder]')?.dataset.dropFolder
  const meta = sessions.get(id)
  const here = !!meta && meta.projectId === projectId && folderKey(meta.cwd ?? '') === folderKey(cwd ?? '')
  sessionDrag.target.value = projectId && !here ? { projectId, ...(cwd ? { cwd } : {}) } : null
  if (!sessionDrag.target.value) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
}

function dropHere(event: DragEvent): void {
  event.preventDefault()
  const chatId = sessionDrag.dragging.value
  if (chatId) {
    const to = sessionDrag.target.value
    sessionDrag.dragging.value = null
    sessionDrag.target.value = null
    const meta = sessions.get(chatId)
    if (meta && to) void chat.move(meta, { ...to })
    return
  }
  const moving = drag.value
  const where = drop.value
  endDrag()
  if (!moving || !where || where.before === moving.id) return
  const layout = layoutOf(projects.projects, projects.sections)
  const next =
    moving.kind === 'project' && where.kind === 'project'
      ? moveProject(layout, moving.id, where.section, where.before)
      : moving.kind === 'section' && where.kind === 'section'
        ? moveSection(layout, moving.id, where.before)
        : moving.kind === 'node' && where.kind === 'node'
          ? dropNode(moving, where)
          : null
  if (next) void attempt(() => projects.arrange(next), 'Verschieben ging nicht')
}

/** Where the line shows: before a project (or at the end of a separator), before a separator (or after the last). */
const lineBeforeProject = (section: string, id: string | null) =>
  drop.value?.kind === 'project' && drop.value.section === section && drop.value.before === id
const lineBeforeSection = (id: string | null) => drop.value?.kind === 'section' && drop.value.before === id
</script>

<template>
  <div ref="root" @dragover="overChatTarget" @dragleave="leave" @drop="dropHere">
    <section
      v-for="(group, index) in groups"
      :key="group.section.id"
      data-list-group
      :class="cn('relative pb-1', drag?.id === group.section.id && 'opacity-50')"
      @dragover="overSection($event, index)"
    >
      <div v-if="lineBeforeSection(group.section.id)" class="pointer-events-none absolute inset-x-1 top-0.5 h-0.5 rounded-full bg-primary" />
      <ContextMenu>
        <ContextMenuTrigger as-child>
          <!-- Stands for the project of the separator's own folder: a chat dropped here goes there. -->
          <div
            data-section-head
            :data-drop-project="group.root?.project.id"
            :class="
              cn(
                'group/section flex items-center gap-1 rounded-lg pt-2.5 pr-1 pb-1 pl-2',
                group.root && sessionDrag.isTarget(group.root.project.id) && 'bg-primary/10 ring-1 ring-primary/50',
              )
            "
            draggable="true"
            @dragstart="startDrag($event, 'section', group.section.id)"
            @dragend="endDrag"
            @dragover="drag && drag.kind !== 'section' && overTop($event, group)"
          >
            <button
              type="button"
              data-list-row
              :aria-expanded="sectionOpen(group.section)"
              class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              :title="group.section.path"
              @click="toggleSection(group.section)"
            >
              <span class="shrink-0 truncate text-[0.72rem] font-medium tracking-wide text-muted-foreground uppercase">{{ group.section.name }}</span>
              <!-- Cut at the start: the end of a path tells it apart. -->
              <span v-if="parentOf(group.section)" class="min-w-0 truncate text-[0.7rem] text-muted-foreground/70" dir="rtl">
                <bdi dir="ltr">{{ parentOf(group.section) }}</bdi>
              </span>
              <ChevronRightIcon
                :class="
                  cn(
                    'size-3 shrink-0 text-muted-foreground transition-[transform,opacity]',
                    sectionOpen(group.section) && 'rotate-90 opacity-0 group-hover/section:opacity-100',
                  )
                "
              />
            </button>
            <SidebarGroupState v-if="!sectionOpen(group.section)" :chats="group.chats" class="mr-1" />
            <span v-if="group.count" class="text-[0.7rem] text-muted-foreground/70 tabular-nums">{{ group.count }}</span>
            <Button
              v-if="!device"
              variant="ghost"
              size="icon-xs"
              :class="group.section.id !== DEFAULT_SECTION_ID && 'opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100'"
              :aria-label="`Projekt zu ${group.section.name} hinzufügen`"
              v-tooltip="'Projekt hinzufügen'"
              @click="addProject(group.section)"
            >
              <FolderPlusIcon />
            </Button>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent class="w-56">
          <ContextMenuItem v-if="!device" @select="addProject(group.section)"><FolderPlusIcon /> Projekt hinzufügen …</ContextMenuItem>
          <template v-if="group.section.path">
            <!-- On another device the project of the folder can't come about from here (no `projects:create`). -->
            <ContextMenuItem v-if="!device || group.root" @select="newChatInSection(group.section)"><PlusIcon /> Neuer Chat im Ordner</ContextMenuItem>
            <template v-if="!device">
              <ContextMenuItem @select="openFolder(group.section.path)"><FolderOpenIcon /> Ordner öffnen</ContextMenuItem>
              <ContextMenuItem @select="ui.promptTarget = { kind: 'section', id: group.section.id }"><ScrollTextIcon /> Prompt …</ContextMenuItem>
              <!-- Its own folder's project has no row of its own: its start commands are here. -->
              <ContextMenuItem v-if="group.root" @select="ui.startCommandsProject = group.root?.project.id ?? null">
                <SquareTerminalIcon /> Startbefehle …
              </ContextMenuItem>
            </template>
          </template>
          <ContextMenuItem @select="renameSection(group.section)"><PencilIcon /> Umbenennen</ContextMenuItem>
          <ContextMenuItem @select="newSection(group.section)"><PlusIcon /> Neuer Trenner</ContextMenuItem>
          <template v-if="group.section.id !== DEFAULT_SECTION_ID">
            <ContextMenuSeparator />
            <ContextMenuItem class="text-destructive" @select="removeSection(group.section)"><Trash2Icon /> Trenner entfernen</ContextMenuItem>
          </template>
        </ContextMenuContent>
      </ContextMenu>

      <div v-if="sectionOpen(group.section)" class="flex flex-col gap-0.5">
        <div v-if="group.root" @dragover="overTop($event, group)">
          <SidebarProject :entry="group.root" :now="now" bare />
        </div>
        <template v-if="group.tree">
          <SidebarProjectNode
            v-for="(node, i) in group.tree"
            :key="node.key"
            :node="node"
            :now="now"
            :section-id="group.section.id"
            :parent="null"
            :siblings="group.tree"
            :index="i"
          />
          <div
            v-if="drop?.kind === 'node' && drop.section === group.section.id && drop.parent === null && drop.before === null"
            class="pointer-events-none mx-1 h-0.5 rounded-full bg-primary"
          />
        </template>
        <template v-else>
          <div
            v-for="(entry, i) in group.projects"
            :key="entry.project.id"
            :class="cn('relative', drag?.id === entry.project.id && 'opacity-50')"
            @dragstart="startDrag($event, 'project', entry.project.id)"
            @dragend="endDrag"
            @dragover="overProject($event, group, i)"
          >
            <div v-if="lineBeforeProject(group.section.id, entry.project.id)" class="pointer-events-none absolute inset-x-1 -top-px h-0.5 rounded-full bg-primary" />
            <SidebarProject :entry="entry" :now="now" draggable />
          </div>
          <div v-if="lineBeforeProject(group.section.id, null)" class="pointer-events-none mx-1 h-0.5 rounded-full bg-primary" />
        </template>
        <button
          v-if="group.quiet"
          type="button"
          data-list-row
          class="rounded-lg py-1 pr-2 pl-7 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground"
          v-tooltip="'Projekte, in denen seit 30 Tagen nichts passiert ist'"
          @click="ui.toggleQuiet(quietKey(group.section))"
        >
          {{ ui.quietShown.has(quietKey(group.section)) ? 'Projekte ohne neue Chats einklappen' : `${group.quiet} ${group.quiet === 1 ? 'Projekt' : 'Projekte'} ohne neue Chats` }}
        </button>
        <p v-if="!group.root && !group.projects.length && !group.quiet" class="px-2 py-1 text-xs text-muted-foreground">
          {{
            group.section.id === DEFAULT_SECTION_ID && !projects.projects.length
              ? 'Noch keine Projekte. Ein Projekt ist ein Ordner, in dem die Agents arbeiten.'
              : 'Noch keine Projekte. Zieh eins hierher.'
          }}
        </p>
      </div>
      <div v-if="index === groups.length - 1 && lineBeforeSection(null)" class="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-primary" />
    </section>

    <p v-if="filtered && !groups.length" class="px-2 py-1.5 text-xs text-muted-foreground">
      <template v-if="ui.sidebarTag !== null">
        {{ liveOnly ? `Kein laufender Chat${device ? ' hier' : ''} hat „${ui.sidebarTag}“.` : `Kein Chat${device ? ' hier' : ''} hat „${ui.sidebarTag}“.` }}
      </template>
      <template v-else>
        {{ device ? 'Gerade läuft hier kein Chat.' : 'Gerade läuft kein Chat. Einer läuft ab der Nachricht, die du ihm schickst, bis er beendet wird.' }}
      </template>
    </p>

    <!-- Filtered, the tree shows what the filter leaves, not where projects go. -->
    <button
      v-if="!filtered"
      type="button"
      class="mt-1 flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground"
      @click="newSection()"
    >
      <PlusIcon class="size-3.5" />
      Neuer Trenner
    </button>
  </div>
</template>
