<script setup lang="ts">
import { computed } from 'vue'
import { useProjectNodeDrag } from '@/composables/useProjectNodeDrag'
import { nodeChats, type ProjectNode } from '@/lib/session-tree'
import { cn } from '@/lib/utils'
import SidebarProject from './SidebarProject.vue'
import SidebarProjectGroup from './SidebarProjectGroup.vue'

/**
 * A node of a separator's tree of projects (shared/project-tree.ts): a project with its subprojects
 * below its chats, or a group of them, and their subnodes the same way. It reports to SidebarTree where a
 * dragged node would go; the line shows it.
 */
defineOptions({ name: 'SidebarProjectNode' })
const props = defineProps<{
  node: ProjectNode
  now: number
  sectionId: string
  /** The node it stands in, null: the separator. */
  parent: string | null
  siblings: readonly ProjectNode[]
  index: number
}>()
const drag = useProjectNodeDrag()
const subtree = computed(() => nodeChats(props.node))
</script>

<template>
  <div
    data-project-node
    :class="cn('relative', drag.isDragging(node.key) && 'opacity-50')"
    @dragstart="drag.start($event, sectionId, node.key, parent)"
    @dragend="drag.end()"
    @dragover="drag.over($event, sectionId, parent, siblings, index)"
  >
    <div v-if="drag.lineBefore(sectionId, parent, node.key)" class="pointer-events-none absolute inset-x-1 -top-px z-10 h-0.5 rounded-full bg-primary" />
    <SidebarProject
      v-if="node.kind === 'project'"
      :entry="node.project.entry"
      :now="now"
      draggable
      :subtree="node.children.length ? subtree : undefined"
    >
      <SidebarProjectNode
        v-for="(child, i) in node.children"
        :key="child.key"
        :node="child"
        :now="now"
        :section-id="sectionId"
        :parent="node.key"
        :siblings="node.children"
        :index="i"
      />
      <div v-if="drag.lineBefore(sectionId, node.key, null)" class="pointer-events-none mx-1 h-0.5 rounded-full bg-primary" />
    </SidebarProject>
    <SidebarProjectGroup v-else :node="node" :section-id="sectionId" :subtree="subtree">
      <SidebarProjectNode
        v-for="(child, i) in node.children"
        :key="child.key"
        :node="child"
        :now="now"
        :section-id="sectionId"
        :parent="node.key"
        :siblings="node.children"
        :index="i"
      />
      <div v-if="drag.lineBefore(sectionId, node.key, null)" class="pointer-events-none mx-1 h-0.5 rounded-full bg-primary" />
    </SidebarProjectGroup>
  </div>
</template>
