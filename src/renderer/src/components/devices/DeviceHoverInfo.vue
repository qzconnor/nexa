<script setup lang="ts">
import { ArrowDownIcon, ArrowUpIcon } from '@lucide/vue'
import { useIntervalFn } from '@vueuse/core'
import { computed, ref } from 'vue'
import { DEVICE_KIND_LABELS, formatByteRate, formatUptime } from '@shared/device-info'
import { Spinner } from '@/components/ui/spinner'
import { useDeviceInfo, useDeviceInfoStore } from '@/stores/device-info'
import DeviceChips from './DeviceChips.vue'
import DeviceIcon from './DeviceIcon.vue'

/**
 * Another device at a glance, in the card over its name in the sidebar: what it is, how long it has
 * been online, its load, battery and ping, and its traffic now. Asked while the card is open.
 */
const props = defineProps<{ id: string; name: string; online: boolean }>()
const infos = useDeviceInfoStore()
useDeviceInfo(() => [props.id])
const now = ref(Date.now())
useIntervalFn(() => (now.value = Date.now()), 1000)

const kind = computed(() => infos.kindOf({ id: props.id, role: 'host' }))
const entry = computed(() => infos.entries.get(props.id))
const info = computed(() => (props.online ? (entry.value?.info ?? null) : null))
const line = computed(() => {
  const i = info.value
  const parts: string[] = [DEVICE_KIND_LABELS[kind.value]]
  if (i?.os) parts.push(i.os)
  if (i?.online != null && entry.value) parts.push(`online seit ${formatUptime(i.online + Math.max(0, now.value - entry.value.at))}`)
  else if (!props.online) parts.push('nicht verbunden')
  return parts.join(' · ')
})
</script>

<template>
  <div class="flex flex-col gap-2">
    <div class="flex items-start gap-2.5">
      <DeviceIcon :kind="kind" :online="online" ring="ring-popover" class="mt-1 size-5 shrink-0 text-muted-foreground" />
      <div class="flex min-w-0 flex-col">
        <span class="truncate text-sm font-medium">{{ name }}</span>
        <!-- Wraps: how long it has been online comes last and is what the card is looked at for. -->
        <span class="text-xs text-muted-foreground">{{ line }}</span>
      </div>
    </div>
    <template v-if="online">
      <p v-if="!info && entry?.error" class="text-xs text-destructive">{{ entry.error }}</p>
      <p v-else-if="!info" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner /> Fragt das Gerät …</p>
      <template v-else>
        <DeviceChips :info="info" />
        <span v-if="info.net.rx !== null && info.net.tx !== null" class="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
          <span class="inline-flex items-center gap-0.5"><ArrowDownIcon class="size-3" />{{ formatByteRate(info.net.rx) }}</span>
          <span class="inline-flex items-center gap-0.5"><ArrowUpIcon class="size-3" />{{ formatByteRate(info.net.tx) }}</span>
        </span>
      </template>
    </template>
  </div>
</template>
