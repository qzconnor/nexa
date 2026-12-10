<script setup lang="ts">
import { ActivityIcon, BatteryChargingIcon, BatteryFullIcon, BatteryLowIcon, BatteryMediumIcon, CpuIcon, MemoryStickIcon } from '@lucide/vue'
import { computed, type Component } from 'vue'
import { formatPercent, type DeviceInfo } from '@shared/device-info'
import { cn } from '@/lib/utils'

/**
 * A device's load, battery and ping in a line of small figures: under its name in Einstellungen › Geräte
 * and in its card in the sidebar. Each with what it means as a tooltip.
 */
const props = defineProps<{ info: DeviceInfo }>()

interface Chip {
  key: string
  icon: Component
  text: string
  hint: string
  warn?: boolean
}

function batteryIcon(level: number, charging: boolean): Component {
  if (charging) return BatteryChargingIcon
  return level < 0.2 ? BatteryLowIcon : level < 0.7 ? BatteryMediumIcon : BatteryFullIcon
}

const chips = computed<Chip[]>(() => {
  const { cpu, memory, battery, net } = props.info
  const list: Chip[] = []
  if (cpu?.load != null) {
    list.push({ key: 'cpu', icon: CpuIcon, text: formatPercent(cpu.load), hint: `Prozessor zu ${formatPercent(cpu.load)} ausgelastet`, warn: cpu.load >= 0.9 })
  }
  if (memory) {
    const share = memory.used / memory.total
    list.push({ key: 'memory', icon: MemoryStickIcon, text: formatPercent(share), hint: `Arbeitsspeicher zu ${formatPercent(share)} belegt`, warn: share >= 0.9 })
  }
  if (battery) {
    list.push({
      key: 'battery',
      icon: batteryIcon(battery.level, battery.charging),
      text: formatPercent(battery.level),
      hint: `Akku ${formatPercent(battery.level)}${battery.charging ? ', lädt' : ''}`,
      warn: !battery.charging && battery.level < 0.2,
    })
  }
  if (net.ping !== null) {
    list.push({ key: 'ping', icon: ActivityIcon, text: `${Math.round(net.ping)} ms`, hint: `Ping zum Server: ${Math.round(net.ping)} ms`, warn: net.ping >= 300 })
  }
  return list
})
</script>

<template>
  <span v-if="chips.length" class="inline-flex min-w-0 items-center gap-2.5 text-xs text-muted-foreground tabular-nums">
    <span v-for="chip in chips" :key="chip.key" :class="cn('inline-flex shrink-0 items-center gap-1', chip.warn && 'text-warning')" v-tooltip="chip.hint">
      <component :is="chip.icon" class="size-3" aria-hidden="true" />
      <span class="sr-only">{{ chip.hint }}</span>
      <span aria-hidden="true">{{ chip.text }}</span>
    </span>
  </span>
</template>
