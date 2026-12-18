<script setup lang="ts">
import { ActivityIcon, BarChart3Icon, CalendarRangeIcon, GaugeIcon, Grid3x3Icon, LayersIcon, NetworkIcon, PieChartIcon } from '@lucide/vue'
import type { Component } from 'vue'
import type { TileType } from '@shared/usage-dashboard'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { TILE_KINDS, type TileKind } from '@/lib/usage-tiles'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'

/** The kinds of tiles to add to the view; a new one comes at the end and can be set up by its menu. */
const open = defineModel<boolean>('open', { required: true })
const store = useUsageDashboardStore()

const ICONS: Record<TileType, Component> = {
  kpi: GaugeIcon,
  timeseries: BarChart3Icon,
  breakdown: PieChartIcon,
  sources: NetworkIcon,
  context: LayersIcon,
  limits: ActivityIcon,
  forecast: CalendarRangeIcon,
  heatmap: Grid3x3Icon,
}

function add(kind: TileKind): void {
  store.addTile(JSON.parse(JSON.stringify(kind.create)))
  open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Kachel hinzufügen</DialogTitle>
        <DialogDescription>Sie kommt ans Ende der Ansicht; Kennzahl, Aufteilung und Größe stellst du über ihr Menü ein.</DialogDescription>
      </DialogHeader>
      <div class="grid gap-2 sm:grid-cols-2">
        <button
          v-for="kind in TILE_KINDS"
          :key="kind.type"
          type="button"
          class="flex items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          @click="add(kind)"
        >
          <component :is="ICONS[kind.type]" class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span class="flex min-w-0 flex-col gap-0.5">
            <span class="text-sm font-medium">{{ kind.label }}</span>
            <span class="text-xs text-muted-foreground">{{ kind.description }}</span>
          </span>
        </button>
      </div>
    </DialogContent>
  </Dialog>
</template>
