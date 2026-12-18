<script setup lang="ts">
import { FilterIcon } from '@lucide/vue'
import { computed } from 'vue'
import type { RenderSpec } from '@shared/chat'
import type { Dimension, TileConfig } from '@shared/usage-dashboard'
import ChartBlock from '@/components/render/ChartBlock.vue'
import { change, formatMetric, formatShare, groupRecords, METRICS } from '@/lib/usage-metrics'
import { axisFormat, FILTER_KEYS } from '@/lib/usage-tiles'
import { cn } from '@/lib/utils'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'
import BasisMark from './BasisMark.vue'

/**
 * A metric split by provider, account, model, project or chat: as a list with bars (a click filters
 * the page by the row, another lets it go), a ring or bars.
 */
const props = defineProps<{ tile: TileConfig }>()
const store = useUsageDashboardStore()

const MAX_SLICES = 6

const def = computed(() => METRICS[props.tile.metric ?? 'tokens'])
const dimension = computed<Dimension>(() => (props.tile.split && props.tile.split !== 'none' ? props.tile.split : 'model'))
const chart = computed(() => props.tile.chart ?? 'list')
const percent = computed(() => store.view?.mode === 'percent' && def.value.additive)

const groups = computed(() => groupRecords(store.records, dimension.value, def.value, store.names))
const max = computed(() => Math.max(0, ...groups.value.map((g) => g.value)))
const before = computed(() => {
  if (!store.compareRecords) return null
  return new Map(groupRecords(store.compareRecords, dimension.value, def.value, store.names).map((g) => [g.key, g.value]))
})

const chosen = computed(() => store.view?.filter[FILTER_KEYS[dimension.value]] as string[] | undefined)
const toggle = (key: string) => store.toggleFilter(dimension.value, key)

const spec = computed<Extract<RenderSpec, { type: 'chart' }> | null>(() => {
  if (chart.value === 'list' || !groups.value.length) return null
  const top = groups.value.slice(0, MAX_SLICES)
  const rest = groups.value.slice(MAX_SLICES).reduce((sum, g) => sum + g.value, 0)
  const rows = top.map((g) => ({ label: g.label, value: percent.value ? (g.share ?? 0) : g.value }))
  if (rest > 0) rows.push({ label: 'Sonstige', value: percent.value ? groups.value.slice(MAX_SLICES).reduce((s, g) => s + (g.share ?? 0), 0) : rest })
  return { type: 'chart', chart: chart.value === 'donut' ? 'donut' : 'bar', x: 'label', series: [{ key: 'value', label: def.value.label }], data: rows }
})
const format = computed(() => axisFormat(def.value.unit, percent.value))

function deltaOf(key: string, value: number): number | null {
  const was = before.value?.get(key)
  return was === undefined ? null : change(value, was)
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-1">
    <div class="flex h-4 items-center justify-end">
      <BasisMark :basis="def.basis(store.records)" />
    </div>
    <p v-if="!groups.length" class="m-auto text-sm text-muted-foreground">Keine Turns im Zeitraum.</p>
    <ChartBlock v-else-if="spec" :spec="spec" :format="format" fill class="min-h-0 flex-1" />
    <ul v-else class="-mx-1 min-h-0 flex-1 overflow-y-auto">
      <li v-for="g in groups" :key="g.key">
        <button
          type="button"
          :class="
            cn(
              'group/row flex w-full flex-col gap-1 rounded-md px-1 py-1.5 text-left hover:bg-muted/60',
              chosen?.includes(g.key) && 'bg-muted',
            )
          "
          v-tooltip="chosen?.includes(g.key) ? 'Filter aufheben' : `Nur ${g.label} zeigen`"
          @click="toggle(g.key)"
        >
          <span class="flex min-w-0 items-baseline gap-2 text-sm">
            <span class="min-w-0 flex-1 truncate">{{ g.label }}</span>
            <FilterIcon :class="cn('size-3 shrink-0 self-center text-muted-foreground opacity-0 group-hover/row:opacity-100', chosen?.includes(g.key) && 'opacity-100')" />
            <span v-if="deltaOf(g.key, g.value) !== null" class="shrink-0 text-xs text-muted-foreground tabular-nums">
              {{ deltaOf(g.key, g.value)! > 0 ? '+' : '' }}{{ formatShare(deltaOf(g.key, g.value)).replace('-', '−') }}
            </span>
            <span class="w-20 shrink-0 text-right font-medium tabular-nums">
              {{ percent ? formatShare(g.share) : formatMetric(def.unit, g.value) }}
            </span>
            <span v-if="!percent && g.share !== null" class="w-11 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{{ formatShare(g.share) }}</span>
          </span>
          <span class="h-1 w-full overflow-hidden rounded-full bg-muted">
            <span class="block h-full rounded-full bg-chart-1" :style="{ width: `${max > 0 ? (g.value / max) * 100 : 0}%` }" />
          </span>
        </button>
      </li>
    </ul>
  </div>
</template>
