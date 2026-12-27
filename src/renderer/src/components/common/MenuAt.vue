<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ContextMenu, ContextMenuContent } from '@/components/ui/context-menu'

/**
 * A right-click menu without a trigger around what it belongs to, for lists with hundreds of rows. The
 * row notes where the click was and shows this beside itself from then on (`v-if="menuAt"`): with a
 * `<ContextMenu>` around each row, its closed menu cost more to make and to update than the row. A new
 * `at` opens it again, there. The slot holds the entries; the keyboard's focus goes back to the row.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<{ at: { x: number; y: number } }>()

const open = ref(false)
watch(
  () => props.at,
  () => (open.value = true),
  { immediate: true },
)
const reference = computed(() => {
  const { x, y } = props.at
  const box = { x, y, left: x, right: x, top: y, bottom: y, width: 0, height: 0 }
  return { getBoundingClientRect: () => box as DOMRect }
})
</script>

<template>
  <ContextMenu v-model:open="open">
    <ContextMenuContent v-bind="$attrs" :reference="reference">
      <slot />
    </ContextMenuContent>
  </ContextMenu>
</template>
