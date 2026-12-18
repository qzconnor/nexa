<script setup lang="ts">
import { useElementSize, useEventListener } from '@vueuse/core'
import { computed, ref } from 'vue'
import { GRID_COLUMNS } from '@shared/usage-dashboard'
import { tileTitle } from '@/lib/usage-tiles'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'
import TileBody from './TileBody.vue'
import TileSettings from './TileSettings.vue'
import UsageTile from './UsageTile.vue'

/**
 * The tiles of the view on a grid of twelve columns and rows of fixed height, packed without gaps.
 * While arranging, a tile moves by its handle (it takes the place of the tile it is dragged onto) and
 * sizes by its corner in whole columns and rows. Narrow, every tile takes the full width.
 */
const store = useUsageDashboardStore()

const ROW_PX = 64
const GAP_PX = 12
const NARROW_PX = 760

const grid = ref<HTMLElement | null>(null)
const { width } = useElementSize(grid)
const narrow = computed(() => width.value > 0 && width.value < NARROW_PX)
const tiles = computed(() => store.view?.tiles ?? [])
const configuring = ref<string | null>(null)

function span(tile: { w: number; h: number }) {
  return { w: narrow.value ? GRID_COLUMNS : tile.w, h: tile.h }
}

// ── Moving ──

const dragging = ref<string | null>(null)
/** The tile the dragged one last took the place of: it stays put until the pointer leaves it. */
let lastTarget: string | null = null

function startDrag(id: string, event: PointerEvent): void {
  dragging.value = id
  lastTarget = null
  ;(event.target as Element).setPointerCapture?.(event.pointerId)
}

function dragOver(event: PointerEvent): void {
  const id = dragging.value
  if (!id) return
  // By the tiles' boxes, not `elementFromPoint`: a tooltip or popover under the pointer would hide the tile.
  const under = [...(grid.value?.querySelectorAll<HTMLElement>(':scope > [data-tile]') ?? [])].find((el) => {
    const r = el.getBoundingClientRect()
    return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom
  })
  const target = under?.dataset.tile ?? null
  if (!target || target === id) {
    // Back over itself: the tile it left may be taken again.
    if (target === id) lastTarget = null
    return
  }
  if (target === lastTarget) return
  lastTarget = target
  const list = tiles.value
  const from = list.findIndex((t) => t.id === id)
  const to = list.findIndex((t) => t.id === target)
  // Forward it goes behind the tile, backward before it: either way it ends up where that tile was.
  store.moveTile(id, from < to ? (list[to + 1]?.id ?? null) : target)
}

// ── Sizing ──

const sizing = ref<{ id: string; x: number; y: number; w: number; h: number; column: number } | null>(null)

function startResize(id: string, event: PointerEvent): void {
  const tile = tiles.value.find((t) => t.id === id)
  if (!tile || !grid.value) return
  // Measured now: the observed width may lag behind (or not have come yet).
  const gridWidth = grid.value.getBoundingClientRect().width
  const column = (gridWidth - GAP_PX * (GRID_COLUMNS - 1)) / GRID_COLUMNS + GAP_PX
  sizing.value = { id, x: event.clientX, y: event.clientY, w: tile.w, h: tile.h, column }
  ;(event.target as Element).setPointerCapture?.(event.pointerId)
}

function resizeOver(event: PointerEvent): void {
  const s = sizing.value
  if (!s) return
  const w = narrow.value ? s.w : s.w + (event.clientX - s.x) / s.column
  const h = s.h + (event.clientY - s.y) / (ROW_PX + GAP_PX)
  const tile = tiles.value.find((t) => t.id === s.id)
  if (tile && (Math.round(w) !== tile.w || Math.round(h) !== tile.h)) store.resizeTile(s.id, w, h)
}

useEventListener(window, 'pointermove', (event: PointerEvent) => {
  if (dragging.value) dragOver(event)
  else if (sizing.value) resizeOver(event)
})
const stop = () => {
  dragging.value = null
  sizing.value = null
}
useEventListener(window, 'pointerup', stop)
useEventListener(window, 'pointercancel', stop)
</script>

<template>
  <div
    ref="grid"
    :class="['grid grid-flow-row-dense', (dragging || sizing) && 'select-none', sizing && 'cursor-nwse-resize', dragging && 'cursor-grabbing']"
    :style="{
      gridTemplateColumns: `repeat(${GRID_COLUMNS}, minmax(0, 1fr))`,
      gridAutoRows: `${ROW_PX}px`,
      gap: `${GAP_PX}px`,
    }"
  >
    <UsageTile
      v-for="tile in tiles"
      :key="tile.id"
      :tile="tile"
      :title="tileTitle(tile)"
      :editing="store.editing"
      :dragging="dragging === tile.id"
      :span="span(tile)"
      @configure="configuring = tile.id"
      @remove="store.removeTile(tile.id)"
      @drag="startDrag(tile.id, $event)"
      @resize="startResize(tile.id, $event)"
    >
      <TileBody :tile="tile" />
    </UsageTile>
  </div>
  <TileSettings :tile-id="configuring" @close="configuring = null" />
</template>
