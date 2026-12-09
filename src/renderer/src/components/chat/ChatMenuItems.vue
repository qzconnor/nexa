<script setup lang="ts">
import { computed } from 'vue'
import type { SessionMeta } from '@shared/types'
import { menuParts, type MenuKind } from '@/components/common/menu-parts'
import SessionMoveMenu from '@/components/layout/SessionMoveMenu.vue'
import type { ChatAction, ChatMenuGroup } from '@/lib/chat-menu'

/**
 * A chat's actions (`chatMenu`) as the items of „Mehr“ in its header or of its context menu in the
 * sidebar: the same list either way. The labels over the groups only in the header's, the wider one.
 */
const props = defineProps<{ kind: MenuKind; meta: SessionMeta; groups: ChatMenuGroup[] }>()
const emit = defineEmits<{ select: [action: ChatAction] }>()
const parts = computed(() => menuParts(props.kind))
</script>

<template>
  <template v-for="(group, index) in groups" :key="group.label || 'end'">
    <component :is="parts.Separator" v-if="index > 0" />
    <component :is="parts.Group">
      <component :is="parts.Label" v-if="kind === 'dropdown' && group.label">{{ group.label }}</component>
      <template v-for="entry in group.entries" :key="entry.action">
        <SessionMoveMenu v-if="entry.action === 'move'" :meta="meta" :kind="kind" />
        <component :is="parts.Item" v-else :variant="entry.destructive ? 'destructive' : 'default'" :disabled="entry.disabled" @select="emit('select', entry.action)">
          <component :is="entry.icon" />
          {{ entry.label }}
          <component :is="parts.Shortcut" v-if="entry.shortcut">{{ entry.shortcut }}</component>
        </component>
      </template>
    </component>
  </template>
</template>
