<script setup lang="ts">
import { ArrowDownRightIcon, ArrowRightIcon, ArrowUpRightIcon } from '@lucide/vue'
import { computed } from 'vue'
import type { TileConfig } from '@shared/usage-dashboard'
import { change, filterCount, formatMetric, formatShare, METRICS, seriesOver } from '@/lib/usage-metrics'
import { bucketsOf, rangeText } from '@/lib/usage-range'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'
import BasisMark from './BasisMark.vue'

/**
 * One figure of the stretch: its value (in the percent mode its share of everything when a filter
 * narrows the records), how it changed against the stretch compared with, and its course.
 */
const props = defineProps<{ tile: TileConfig }>()
const store = useUsageDashboardStore()

const def = computed(() => METRICS[props.tile.metric ?? 'tokens'])
const value = computed(() => def.value.value(store.records))
const basis = computed(() => def.value.basis(store.records))
const before = computed(() => (store.compareRecords ? def.value.value(store.compareRecords) : null))
const delta = computed(() => change(value.value, before.value))

/** The share only says something when a filter leaves records out. */
const share = computed(() => {
  if (store.view?.mode !== 'percent' || !def.value.additive || !filterCount(store.view.filter)) return null
  const all = def.value.value(store.allRecords)
  return all && value.value !== null ? (value.value / all) * 100 : null
})

const spark = computed(() => {
  if (!store.range) return null
  const buckets = bucketsOf(store.range)
  if (buckets.length < 2) return null
  const values = seriesOver(store.records, buckets, def.value, 'none', store.names).rows.map((r) => Number(r.value) || 0)
  const max = Math.max(...values)
  if (!(max > 0)) return null
  const step = 100 / (values.length - 1)
  const points = values.map((v, i) => `${(i * step).toFixed(2)},${(28 - (v / max) * 26).toFixed(2)}`)
  return { line: `M${points.join(' L')}`, area: `M0,30 L${points.join(' L')} L100,30 Z` }
})

const compareTitle = computed(() =>
  store.compare && before.value !== null ? `Vergleichszeitraum (${rangeText(store.compare)}): ${formatMetric(def.value.unit, before.value)}` : '',
)
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="flex items-baseline gap-2">
      <span class="text-2xl font-semibold tracking-tight tabular-nums">
        {{ share !== null ? formatShare(share) : formatMetric(def.unit, value) }}
      </span>
      <BasisMark :basis="basis" />
    </div>
    <div class="flex min-h-4 items-center gap-1 text-xs text-muted-foreground">
      <template v-if="share !== null">von allem im Zeitraum · {{ formatMetric(def.unit, value) }}</template>
      <span v-else-if="delta !== null" v-tooltip="compareTitle" class="inline-flex items-center gap-0.5 tabular-nums">
        <ArrowUpRightIcon v-if="delta > 0.5" class="size-3.5" />
        <ArrowDownRightIcon v-else-if="delta < -0.5" class="size-3.5" />
        <ArrowRightIcon v-else class="size-3.5" />
        {{ delta > 0 ? '+' : '' }}{{ formatShare(delta).replace('-', '−') }} zum Vergleich
      </span>
      <span v-else-if="store.compareRecords && before === 0 && value" v-tooltip="compareTitle">neu im Zeitraum</span>
    </div>
    <svg v-if="spark && tile.h >= 2" viewBox="0 0 100 30" preserveAspectRatio="none" class="mt-auto h-8 w-full min-h-0 text-chart-1" aria-hidden="true">
      <path :d="spark.area" fill="currentColor" opacity="0.12" />
      <path :d="spark.line" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
    </svg>
  </div>
</template>
