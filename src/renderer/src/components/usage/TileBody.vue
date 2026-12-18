<script setup lang="ts">
import type { TileConfig } from '@shared/usage-dashboard'
import BreakdownTile from './BreakdownTile.vue'
import ContextTile from './ContextTile.vue'
import ForecastTile from './ForecastTile.vue'
import HeatmapTile from './HeatmapTile.vue'
import KpiTile from './KpiTile.vue'
import LimitsTile from './LimitsTile.vue'
import SeriesTile from './SeriesTile.vue'
import SourcesTile from './SourcesTile.vue'

/** What a tile shows, by its kind. */
defineProps<{ tile: TileConfig }>()
</script>

<template>
  <KpiTile v-if="tile.type === 'kpi'" :tile="tile" />
  <SeriesTile v-else-if="tile.type === 'timeseries'" :tile="tile" />
  <BreakdownTile v-else-if="tile.type === 'breakdown'" :tile="tile" />
  <SourcesTile v-else-if="tile.type === 'sources'" :tile="tile" />
  <ContextTile v-else-if="tile.type === 'context'" :tile="tile" />
  <LimitsTile v-else-if="tile.type === 'limits'" />
  <ForecastTile v-else-if="tile.type === 'forecast'" :tile="tile" />
  <HeatmapTile v-else-if="tile.type === 'heatmap'" :tile="tile" />
</template>
