<script setup lang="ts">
import { FolderIcon, FolderInputIcon, FolderSearchIcon, LayersIcon } from '@lucide/vue'
import { computed } from 'vue'
import { isSectionRoot, sectionIdOf } from '@shared/sections'
import type { Project, SessionMeta } from '@shared/types'
import { menuParts, type MenuKind } from '@/components/common/menu-parts'
import { useChatActions } from '@/composables/useChatActions'
import { useDevice } from '@/stores/device'
import { useProjectsStore } from '@/stores/projects'

/**
 * „Verschieben nach“ in the menus of a chat, as in the Claude Manager: the projects under their
 * separators, or any folder. The chat goes on there with its conversation. Greyed out while it works.
 */
const props = withDefaults(defineProps<{ meta: SessionMeta; kind?: MenuKind }>(), { kind: 'context' })
const parts = computed(() => menuParts(props.kind))
const projects = useProjectsStore()
const chat = useChatActions()
const working = computed(() => chat.working(props.meta.id))
/** Another device's chat: its folders are there, the dialog here couldn't pick one. */
const device = useDevice()

/** The separators with their projects in the sidebar's order, the one of the separator's own folder first. */
const groups = computed(() =>
  projects.sections
    .map((section) => {
      const own = projects.projects.filter((p) => sectionIdOf(p, projects.sections) === section.id)
      return { section, projects: [...own.filter((p) => isSectionRoot(p, section)), ...own.filter((p) => !isSectionRoot(p, section))] }
    })
    .filter((group) => group.projects.length),
)
/** With one separator its level would only be another click. */
const flat = computed(() => groups.value.length === 1)

/** The project's own folder is where the chat is already; from a folder in it, it can still go there. */
const here = (project: Project) => project.id === props.meta.projectId && !props.meta.cwd
const moveTo = (project: Project) => void chat.move(props.meta, { projectId: project.id })
</script>

<template>
  <component :is="parts.Sub">
    <!-- The dropdown's trigger has no look of its own for disabled. -->
    <component :is="parts.SubTrigger" :disabled="working" class="data-disabled:pointer-events-none data-disabled:opacity-50">
      <FolderInputIcon />
      Verschieben nach
      <component :is="parts.Shortcut" v-if="working" class="tracking-normal">arbeitet</component>
    </component>
    <component :is="parts.SubContent" :class="[parts.subHeight, 'w-60 overflow-y-auto']">
      <template v-if="flat">
        <component :is="parts.Item" v-for="project in groups[0]!.projects" :key="project.id" :disabled="here(project)" @select="moveTo(project)">
          <FolderIcon />
          <span class="min-w-0 truncate">{{ project.name }}</span>
          <component :is="parts.Shortcut" v-if="here(project)" class="tracking-normal">hier</component>
        </component>
      </template>
      <template v-else>
        <component :is="parts.Sub" v-for="group in groups" :key="group.section.id">
          <component :is="parts.SubTrigger">
            <LayersIcon />
            <span class="min-w-0 truncate">{{ group.section.name }}</span>
          </component>
          <component :is="parts.SubContent" :class="[parts.subHeight, 'w-60 overflow-y-auto']">
            <component :is="parts.Item" v-for="project in group.projects" :key="project.id" :disabled="here(project)" @select="moveTo(project)">
              <FolderIcon />
              <span class="min-w-0 truncate">{{ project.name }}</span>
              <component :is="parts.Shortcut" v-if="here(project)" class="tracking-normal">hier</component>
            </component>
          </component>
        </component>
      </template>
      <template v-if="!device">
        <component :is="parts.Separator" v-if="groups.length" />
        <component :is="parts.Item" @select="chat.moveElsewhere(meta)">
          <FolderSearchIcon />
          Anderer Ordner …
        </component>
      </template>
    </component>
  </component>
</template>
