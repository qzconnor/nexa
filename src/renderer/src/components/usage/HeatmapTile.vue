<script setup lang="ts">
import { computed } from 'vue'
import type { TileConfig } from '@shared/usage-dashboard'
import { formatMetric, METRICS, weekHours } from '@/lib/usage-metrics'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'
import BasisMark from './BasisMark.vue'

/** A metric by weekday and hour of the stretch: the darker a cell, the more happened then. */
const props = defineProps<{ tile: TileConfig }>()
const store = useUsageDashboardStore()

const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
const def = computed(() => METRICS[props.tile.metric ?? 'tokens'])
const cells = computed(() => weekHours(store.records, def.value))
const max = computed(() => Math.max(0, ...cells.value.flat()))
const percent = computed(() => store.view?.mode === 'percent' && def.value.additive)
const total = computed(() => cells.value.flat().reduce((a, b) => a + b, 0))

function title(day: number, hour: number, value: number): string {
  const amount = percent.value && total.value > 0 ? `${((value / total.value) * 100).toLocaleString('de', { maximumFractionDigits: 1 })} %` : formatMetric(def.value.unit, value)
  return `${DAYS[day]}, ${hour}–${hour + 1} Uhr: ${amount}`
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-1">
    <div class="flex h-4 items-center justify-end">
      <BasisMark :basis="def.basis(store.records)" />
    </div>
    <p v-if="!max" class="m-auto text-sm text-muted-foreground">Keine Turns im Zeitraum.</p>
    <div v-else class="grid min-h-0 flex-1 grid-cols-[auto_repeat(24,minmax(0,1fr))] grid-rows-[repeat(7,minmax(0,1fr))_auto] gap-0.5 text-[10px] text-muted-foreground">
      <template v-for="(row, day) in cells" :key="day">
        <span class="flex items-center pr-1.5">{{ DAYS[day] }}</span>
        <span
          v-for="(value, hour) in row"
          :key="hour"
          v-tooltip="title(day, hour, value)"
          class="min-h-1.5 rounded-[3px]"
          :style="{ background: value ? 'var(--chart-1)' : 'var(--muted)', opacity: value ? 0.15 + 0.85 * Math.sqrt(value / max) : 1 }"
        />
      </template>
      <span />
      <span v-for="hour in 24" :key="`h${hour}`" class="pt-0.5 text-center">{{ (hour - 1) % 6 === 0 ? hour - 1 : '' }}</span>
    </div>
  </div>
</template>
