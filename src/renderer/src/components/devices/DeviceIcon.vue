<script setup lang="ts">
import { GlobeIcon, LaptopIcon, MonitorIcon, SmartphoneIcon, TabletIcon } from '@lucide/vue'
import { computed } from 'vue'
import { DEVICE_KIND_LABELS, type DeviceKind } from '@shared/device-info'
import { cn } from '@/lib/utils'

/**
 * A device by what it is (PC, laptop, phone, tablet, browser); with `online` a dot for it, ringed in the
 * colour of what is behind (`ring`).
 */
const props = withDefaults(defineProps<{ kind: DeviceKind; online?: boolean; ring?: string; class?: string }>(), { online: undefined, ring: 'ring-card', class: undefined })

const ICONS = { desktop: MonitorIcon, laptop: LaptopIcon, phone: SmartphoneIcon, tablet: TabletIcon, browser: GlobeIcon } as const
const icon = computed(() => ICONS[props.kind])
</script>

<template>
  <span :class="cn('relative inline-flex shrink-0', props.class)" :aria-label="DEVICE_KIND_LABELS[kind]" role="img">
    <component :is="icon" class="size-full" aria-hidden="true" />
    <span
      v-if="online !== undefined"
      :class="cn('absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-2', ring, online ? 'bg-success' : 'bg-muted-foreground/40')"
      aria-hidden="true"
    />
  </span>
</template>
