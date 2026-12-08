<script setup lang="ts">
import { ClockIcon } from '@lucide/vue'
import { ContextMenuLabel } from '@/components/ui/context-menu'
import { formatClock, formatDay } from '@/lib/format'

/**
 * The head of a menu on a message or a step: when it was („Heute · 16:09“, `after` behind it, such as
 * how long it ran), below what it is (the slot), then a line to the actions.
 */
defineProps<{ ts: number; after?: string }>()
</script>

<template>
  <ContextMenuLabel class="flex flex-col gap-1 px-2 pt-1.5 pb-1.5 font-normal">
    <span class="flex items-center gap-1.5 text-[0.8rem] font-medium text-foreground tabular-nums">
      <ClockIcon class="size-3.5 shrink-0 text-muted-foreground" />
      {{ formatDay(ts) }} · {{ formatClock(ts) }}<template v-if="after"> · {{ after }}</template>
    </span>
    <span class="flex min-w-0 items-center gap-1.5 text-[0.72rem] text-muted-foreground">
      <slot />
    </span>
  </ContextMenuLabel>
</template>
