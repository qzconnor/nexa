<script setup lang="ts">
import { computed } from 'vue'
import type { Basis } from '@/lib/usage-metrics'
import { cn } from '@/lib/utils'

/**
 * Whether a value was measured or estimated, everywhere on the usage page alike: measured values
 * stand as they are (with `always` a quiet „gemessen“), estimated ones carry „≈ geschätzt“, mixed ones
 * „≈ teils geschätzt“. `compact`: only the „≈“, for the rows of a tree.
 */
const props = defineProps<{ basis: Basis; always?: boolean; compact?: boolean; class?: string }>()

const mark = computed(() => {
  switch (props.basis) {
    case 'estimated':
      return { text: '≈ geschätzt', title: 'Geschätzt: aus den Texten der Nachrichten und Werkzeuge berechnet, nicht von der CLI gezählt.' }
    case 'mixed':
      return { text: '≈ teils geschätzt', title: 'Teils gemessen, teils geschätzt: nicht jede CLI oder jeder ältere Turn nennt diesen Wert.' }
    case 'measured':
      return props.always ? { text: 'gemessen', title: 'Gemessen: so hat die CLI es gezählt.' } : null
    default:
      return null
  }
})
</script>

<template>
  <span v-if="mark && compact && basis !== 'measured'" v-tooltip="mark.title" :class="cn('shrink-0 text-muted-foreground', props.class)" :aria-label="mark.text">≈</span>
  <span
    v-else-if="mark && !compact"
    v-tooltip="mark.title"
    :class="
      cn(
        'inline-flex shrink-0 items-center rounded px-1 text-[0.65rem] leading-4 font-medium whitespace-nowrap text-muted-foreground',
        basis !== 'measured' && 'border border-dashed border-muted-foreground/50',
        props.class,
      )
    "
  >
    {{ mark.text }}
  </span>
</template>
