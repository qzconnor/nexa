<script setup lang="ts">
import { FolderTreeIcon } from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { useId } from 'vue'
import type { FileTouchKind } from '@shared/files'

/**
 * The icon of the button that shows a chat's files. While the agent works in them and the panel is
 * closed (`activity`), a light runs across it in the colour of what it does, as across the names in the
 * tree (`data-touch` on the button sets `--touch`); without motion it only takes the colour.
 */
defineProps<{ activity: FileTouchKind | null }>()

// The light is a gradient the icon's lines are drawn with.
const shine = `files-shine-${useId()}`
const still = useMediaQuery('(prefers-reduced-motion: reduce)')
</script>

<template>
  <!-- In the icon's own units (24 wide): a bright band runs from left to right. -->
  <svg v-if="activity && !still" aria-hidden="true" class="absolute size-0">
    <defs>
      <linearGradient :id="shine" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="24" y2="0">
        <stop offset="0.3" style="stop-color: var(--touch)" />
        <stop offset="0.5" style="stop-color: color-mix(in oklab, var(--touch) 25%, var(--foreground))" />
        <stop offset="0.7" style="stop-color: var(--touch)" />
        <animateTransform attributeName="gradientTransform" type="translate" from="-24 0" to="24 0" dur="1.3s" repeatCount="indefinite" />
      </linearGradient>
    </defs>
  </svg>
  <FolderTreeIcon :style="activity && !still ? { stroke: `url(#${shine})` } : undefined" />
</template>
