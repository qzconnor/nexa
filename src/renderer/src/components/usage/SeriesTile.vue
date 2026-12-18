<script setup lang="ts">
import { computed } from 'vue'
import type { RenderSpec } from '@shared/chat'
import type { TileConfig } from '@shared/usage-dashboard'
import ChartBlock from '@/components/render/ChartBlock.vue'
import { METRICS, seriesOver } from '@/lib/usage-metrics'
import { bucketsOf, granularityOf } from '@/lib/usage-range'
import { axisFormat } from '@/lib/usage-tiles'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'
import BasisMark from './BasisMark.vue'

/**
 * A metric over the stretch in hours, days or weeks, split into series. In the percent mode each bar
 * shows how the series share it (unsplit: each bucket's share of the stretch); the stretch compared
 * with follows as a dashed line, bucket by bucket.
 */
const props = defineProps<{ tile: TileConfig }>()
const store = useUsageDashboardStore()

const def = computed(() => METRICS[props.tile.metric ?? 'tokens'])
const split = computed(() => props.tile.split ?? 'none')
const chart = computed(() => (props.tile.chart === 'line' || props.tile.chart === 'area' ? props.tile.chart : 'bar'))
const percent = computed(() => store.view?.mode === 'percent' && def.value.additive)

const spec = computed<Extract<RenderSpec, { type: 'chart' }> | null>(() => {
  const range = store.range
  if (!range || !store.records.length) return null
  const buckets = bucketsOf(range)
  const compare = !percent.value && store.compare && store.compareRecords ? { records: store.compareRecords, buckets: bucketsOf(store.compare, granularityOf(range)) } : undefined
  const data = seriesOver(store.records, buckets, def.value, split.value, store.names, { percent: percent.value && split.value !== 'none', compare })
  if (percent.value && split.value === 'none') {
    const total = data.rows.reduce((sum, r) => sum + (Number(r.value) || 0), 0)
    if (total > 0) for (const r of data.rows) r.value = ((Number(r.value) || 0) / total) * 100
  }
  return { type: 'chart', chart: chart.value, x: 'x', series: data.series, data: data.rows, stacked: chart.value === 'bar' && split.value !== 'none' }
})
const format = computed(() => axisFormat(def.value.unit, percent.value))
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-1">
    <div class="flex h-4 items-center justify-end">
      <BasisMark :basis="def.basis(store.records)" />
    </div>
    <ChartBlock v-if="spec" :spec="spec" :format="format" fill dashed="compare" class="min-h-0 flex-1" />
    <p v-else class="m-auto text-sm text-muted-foreground">Keine Turns im Zeitraum.</p>
  </div>
</template>
