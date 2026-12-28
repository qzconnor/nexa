<script setup lang="ts">
import { GripVerticalIcon, MoreHorizontalIcon, SlidersHorizontalIcon, Trash2Icon } from '@lucide/vue'
import type { TileConfig } from '@shared/usage-dashboard'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

/**
 * The frame of a tile: its title, its menu, and while the page is being arranged a handle to move it
 * and a corner to size it by (the grid does both, `UsageGrid`).
 */
defineProps<{ tile: TileConfig; title: string; editing: boolean; dragging?: boolean; span: { w: number; h: number } }>()
const emit = defineEmits<{ configure: []; remove: []; drag: [event: PointerEvent]; resize: [event: PointerEvent] }>()
</script>

<template>
  <section
    :data-tile="tile.id"
    :class="
      cn(
        'group/tile relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-card-foreground',
        editing && 'ring-1 ring-border ring-offset-0',
        dragging && 'opacity-50 ring-2 ring-primary',
      )
    "
    :style="{ gridColumn: `span ${span.w} / span ${span.w}`, gridRow: `span ${span.h} / span ${span.h}` }"
  >
    <header class="flex min-h-9 shrink-0 items-center gap-1.5 px-3 pt-2">
      <button
        v-if="editing"
        type="button"
        class="-ml-1.5 flex size-6 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted active:cursor-grabbing"
        aria-label="Kachel verschieben" v-tooltip="'Kachel verschieben'"
        @pointerdown.prevent="emit('drag', $event)"
      >
        <GripVerticalIcon class="size-4" />
      </button>
      <h2 class="min-w-0 flex-1 truncate text-sm font-medium">{{ title }}</h2>
      <slot name="actions" />
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon-sm" class="-mr-1.5 size-7 text-muted-foreground opacity-0 group-hover/tile:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100" aria-label="Kachel-Menü" v-tooltip="'Kachel-Menü'">
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-auto min-w-44 *:whitespace-nowrap">
          <DropdownMenuItem @select="emit('configure')"><SlidersHorizontalIcon />Einstellungen …</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" @select="emit('remove')"><Trash2Icon />Entfernen</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
    <div class="flex min-h-0 flex-1 flex-col px-3 pt-1 pb-3">
      <slot />
    </div>
    <button
      v-if="editing"
      type="button"
      class="absolute right-0.5 bottom-0.5 flex size-5 cursor-nwse-resize touch-none items-end justify-end rounded-br-lg p-0.5 text-muted-foreground hover:text-foreground"
      aria-label="Größe ändern" v-tooltip="'Größe ändern'"
      @pointerdown.prevent="emit('resize', $event)"
    >
      <svg viewBox="0 0 10 10" class="size-3" aria-hidden="true"><path d="M9 3 3 9M9 6 6 9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
    </button>
  </section>
</template>
