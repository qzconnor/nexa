<script setup lang="ts">
import { computed } from 'vue'
import { DIMENSIONS, GRID_COLUMNS, MAX_ROWS, type ChartKind, type Dimension, type MetricId } from '@shared/usage-dashboard'
import SegmentedControl from '@/components/common/SegmentedControl.vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DIMENSION_LABELS, METRIC_GROUPS, METRICS } from '@/lib/usage-metrics'
import { CHART_LABELS, tileKind, tileTitle } from '@/lib/usage-tiles'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'

/** A tile's settings: its title, what it shows and how, its size. Changes show at once. */
const props = defineProps<{ tileId: string | null }>()
const emit = defineEmits<{ close: [] }>()
const store = useUsageDashboardStore()

const tile = computed(() => store.view?.tiles.find((t) => t.id === props.tileId) ?? null)
const kind = computed(() => (tile.value ? tileKind(tile.value.type) : null))
const has = (option: string) => !!kind.value?.options.includes(option as never)

const metrics = computed(() => METRIC_GROUPS.map((group) => ({ group, items: Object.values(METRICS).filter((m) => m.group === group) })))
const splits = computed<{ value: Dimension | 'none'; label: string }[]>(() => [
  ...(tile.value?.type === 'timeseries' ? [{ value: 'none' as const, label: 'Nicht aufteilen' }] : []),
  ...DIMENSIONS.map((d) => ({ value: d, label: DIMENSION_LABELS[d] })),
])
const charts = computed(() => (kind.value?.charts ?? []).map((c) => ({ value: c, label: CHART_LABELS[c] })))
const autoTitle = computed(() => (tile.value ? tileTitle({ ...tile.value, title: undefined }) : ''))

function patch(values: Parameters<typeof store.updateTile>[1]): void {
  if (tile.value) store.updateTile(tile.value.id, values)
}
function setTitle(value: string | number): void {
  const title = String(value).trim().slice(0, 80)
  patch({ title: title || undefined })
}
function setSize(axis: 'w' | 'h', value: string | number): void {
  const n = Number(value)
  if (!tile.value || !Number.isFinite(n)) return
  store.resizeTile(tile.value.id, axis === 'w' ? n : tile.value.w, axis === 'h' ? n : tile.value.h)
}
</script>

<template>
  <Dialog :open="!!tile" @update:open="(open) => !open && emit('close')">
    <DialogContent v-if="tile && kind" class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{{ kind.label }}</DialogTitle>
        <DialogDescription>{{ kind.description }}</DialogDescription>
      </DialogHeader>
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-1.5">
          <Label for="tile-title">Titel</Label>
          <Input id="tile-title" :model-value="tile.title ?? ''" :placeholder="autoTitle" @update:model-value="setTitle" />
        </div>
        <div v-if="has('metric')" class="flex flex-col gap-1.5">
          <Label>Kennzahl</Label>
          <Select :model-value="tile.metric ?? 'tokens'" @update:model-value="(v) => patch({ metric: v as MetricId })">
            <SelectTrigger class="w-full"><SelectValue /></SelectTrigger>
            <SelectContent class="max-h-80">
              <SelectGroup v-for="g in metrics" :key="g.group">
                <SelectLabel>{{ g.group }}</SelectLabel>
                <SelectItem v-for="m in g.items" :key="m.id" :value="m.id">{{ m.label }}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <p class="text-xs text-muted-foreground">{{ METRICS[tile.metric ?? 'tokens'].description }}</p>
        </div>
        <div v-if="has('split')" class="flex flex-col gap-1.5">
          <Label>Aufteilen nach</Label>
          <Select :model-value="tile.split ?? (tile.type === 'timeseries' ? 'none' : 'model')" @update:model-value="(v) => patch({ split: v as Dimension | 'none' })">
            <SelectTrigger class="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="s in splits" :key="s.value" :value="s.value">{{ s.label }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div v-if="has('chart') && charts.length" class="flex flex-col gap-1.5">
          <Label>Darstellung</Label>
          <SegmentedControl :model-value="tile.chart ?? charts[0]!.value" :options="charts" @update:model-value="(v: ChartKind) => patch({ chart: v })" />
        </div>
        <p v-if="has('chat') || has('window') || has('scenarios')" class="text-xs text-muted-foreground">
          {{ has('chat') ? 'Den Chat wählst du oben in der Kachel.' : 'Limitfenster und Szenarien wählst du oben in der Kachel.' }}
        </p>
        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1.5">
            <Label for="tile-w">Breite (Spalten von {{ GRID_COLUMNS }})</Label>
            <Input id="tile-w" type="number" min="2" :max="GRID_COLUMNS" :model-value="tile.w" @update:model-value="(v) => setSize('w', v)" />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for="tile-h">Höhe (Zeilen)</Label>
            <Input id="tile-h" type="number" min="2" :max="MAX_ROWS" :model-value="tile.h" @update:model-value="(v) => setSize('h', v)" />
          </div>
        </div>
      </div>
      <DialogFooter>
        <Button @click="emit('close')">Fertig</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
