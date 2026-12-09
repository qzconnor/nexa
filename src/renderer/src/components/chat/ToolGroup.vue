<script setup lang="ts">
import { ChevronRightIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import type { ToolItem } from '@shared/chat'
import { toolSummary } from '@/lib/tools'
import { cn } from '@/lib/utils'
import { useSettingsStore } from '@/stores/settings'
import ToolRow from './ToolRow.vue'

/**
 * Tool calls in a row. A few are listed as they are; a long run folds into its summary, with the
 * last calls and the failed ones still visible.
 */
const props = defineProps<{ tools: ToolItem[] }>()
const settings = useSettingsStore()

const FOLD_FROM = 6
const SHOWN_WHILE_FOLDED = 3
const open = ref(false)
const running = computed(() => props.tools.some((t) => t.status === 'running' || t.status === 'pending'))
const foldable = computed(() => props.tools.length >= FOLD_FROM)
/**
 * Folded, the last calls show, every change to a file (in the CLIs no diff hides in a summary), and
 * every call that failed or was refused: a failed test run in the middle of a long row matters most.
 */
const shown = computed(() => {
  if (!foldable.value || open.value) return props.tools
  const tail = props.tools.length - SHOWN_WHILE_FOLDED
  const diffsOpen = !settings.settings.chat.collapseDiffs
  return props.tools.filter((tool, i) => i >= tail || (diffsOpen && !!tool.changes?.length) || tool.status === 'error' || tool.status === 'denied')
})
const hidden = computed(() => props.tools.length - shown.value.length)
const summary = computed(() => toolSummary(props.tools))
</script>

<template>
  <div class="relative my-2 flex flex-col border-l-2 border-border/70 pl-1.5">
    <button
      v-if="foldable"
      type="button"
      class="flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
      :aria-expanded="open"
      @click="open = !open"
    >
      <ChevronRightIcon :class="cn('size-3.5 transition-transform', open && 'rotate-90')" />
      <span :class="running && 'text-shimmer'">{{ summary }}</span>
      <span v-if="hidden" class="opacity-70">· {{ hidden }} weitere</span>
    </button>
    <ToolRow v-for="tool in shown" :key="tool.id" :tool="tool" />
  </div>
</template>
