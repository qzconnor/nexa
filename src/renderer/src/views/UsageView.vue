<script setup lang="ts">
import { CheckIcon, ChevronDownIcon, CopyPlusIcon, LayoutGridIcon, PencilIcon, PlusIcon, RefreshCwIcon, RotateCcwIcon, Trash2Icon, XIcon } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'
import { DIMENSIONS } from '@shared/usage-dashboard'
import SegmentedControl from '@/components/common/SegmentedControl.vue'
import FilterPopover from '@/components/usage/FilterPopover.vue'
import RangePicker from '@/components/usage/RangePicker.vue'
import TileCatalog from '@/components/usage/TileCatalog.vue'
import UsageGrid from '@/components/usage/UsageGrid.vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useVisibleInterval } from '@/composables/useVisibleInterval'
import { formatRelative } from '@/lib/format'
import { compactNumber, DIMENSION_LABELS } from '@/lib/usage-metrics'
import { FILTER_KEYS } from '@/lib/usage-tiles'
import { useUiStore } from '@/stores/ui'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'

/**
 * The usage page: tiles of figures, charts, the sources of the tokens, the context of a chat, the
 * limits and their forecast, arranged freely and kept as views. Each view has its stretch of time (and
 * one to compare with), its filter and whether values show as numbers or shares.
 */
const store = useUsageDashboardStore()
const ui = useUiStore()
const catalog = ref(false)

const RELOAD_MS = 60_000

onMounted(async () => {
  const first = !store.state
  await store.load()
  // The first load starts the records itself (the store watches the view's stretch).
  if (!first) void store.refresh()
})
// Turns end while the page is open: now and then the records anew.
useVisibleInterval(() => void store.refresh(), RELOAD_MS)

const MODES = [
  { value: 'absolute', label: 'Absolut' },
  { value: 'percent', label: 'Anteile %' },
] as const

const chips = computed(() => {
  const filter = store.view?.filter
  if (!filter) return []
  return DIMENSIONS.flatMap((d) => ((filter[FILTER_KEYS[d]] as string[] | undefined) ?? []).map((key) => ({ dimension: d, key, label: `${DIMENSION_LABELS[d]}: ${store.names(d, key)}` })))
})

const summary = computed(() => {
  const n = store.records.length
  const chats = new Set(store.records.map((r) => r.sessionId)).size
  if (!n) return 'Keine Turns im Zeitraum'
  return `${compactNumber(n)} ${n === 1 ? 'Turn' : 'Turns'} in ${chats} ${chats === 1 ? 'Chat' : 'Chats'}`
})

async function newView(): Promise<void> {
  const name = await ui.ask({ title: 'Neue Ansicht', description: 'Sie beginnt als Kopie der aktuellen Ansicht.', confirmText: 'Anlegen', input: { placeholder: 'Name der Ansicht' } })
  if (name?.trim()) store.createView(name.trim().slice(0, 60))
}

async function renameView(): Promise<void> {
  const name = await ui.ask({ title: 'Ansicht umbenennen', confirmText: 'Umbenennen', input: { value: store.view?.name ?? '' } })
  if (name?.trim()) store.renameView(name)
}

async function resetView(): Promise<void> {
  const ok = await ui.confirm({ title: 'Ansicht zurücksetzen?', description: 'Kacheln, Zeitraum und Filter werden wie in der Standardansicht; der Name bleibt.', confirmText: 'Zurücksetzen' })
  if (ok) store.resetView()
}

async function deleteView(): Promise<void> {
  const ok = await ui.confirm({ title: `„${store.view?.name}“ löschen?`, confirmText: 'Löschen', destructive: true })
  if (ok) store.deleteView()
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
    <div class="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-6 py-6">
      <header class="flex flex-wrap items-center gap-2">
        <div class="mr-auto flex min-w-0 items-center gap-2">
          <h1 class="text-xl font-semibold tracking-tight">Verbrauch</h1>
          <DropdownMenu v-if="store.state">
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" class="gap-1.5 px-2 text-muted-foreground">
                <span class="max-w-48 truncate">{{ store.view?.name }}</span>
                <ChevronDownIcon class="size-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" class="w-60">
              <DropdownMenuLabel>Ansichten</DropdownMenuLabel>
              <DropdownMenuRadioGroup :model-value="store.state.activeId" @update:model-value="(id) => store.setActive(String(id))">
                <DropdownMenuRadioItem v-for="v in store.state.views" :key="v.id" :value="v.id">
                  <span class="truncate">{{ v.name }}</span>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem @select="newView"><CopyPlusIcon />Neue Ansicht …</DropdownMenuItem>
              <DropdownMenuItem @select="renameView"><PencilIcon />Umbenennen …</DropdownMenuItem>
              <DropdownMenuItem @select="resetView"><RotateCcwIcon />Zurücksetzen …</DropdownMenuItem>
              <DropdownMenuItem v-if="store.state.views.length > 1" variant="destructive" @select="deleteView"><Trash2Icon />Löschen …</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <template v-if="store.view && store.range">
          <RangePicker
            :range="store.view.range"
            :resolved="store.range"
            :compare="store.view.compare"
            :compare-resolved="store.compare"
            @range="store.setRange"
            @compare="store.setCompare"
          />
          <FilterPopover />
          <SegmentedControl :model-value="store.view.mode" :options="MODES" @update:model-value="store.setMode" />
          <Button v-if="store.editing" variant="outline" @click="catalog = true">
            <PlusIcon data-icon="inline-start" />
            Kachel
          </Button>
          <Button :variant="store.editing ? 'default' : 'outline'" @click="store.editing = !store.editing">
            <CheckIcon v-if="store.editing" data-icon="inline-start" />
            <LayoutGridIcon v-else data-icon="inline-start" />
            {{ store.editing ? 'Fertig' : 'Anordnen' }}
          </Button>
          <Button variant="ghost" size="icon" :disabled="store.loading" v-tooltip="'Aktualisieren'" aria-label="Aktualisieren" @click="store.refresh()">
            <Spinner v-if="store.loading" />
            <RefreshCwIcon v-else />
          </Button>
        </template>
      </header>

      <div v-if="store.view" class="-mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
        <span>{{ summary }}</span>
        <span v-if="store.data">· Stand {{ formatRelative(store.data.at) }}</span>
        <span v-if="store.editing" class="text-foreground">· Kacheln am Griff ziehen, an der Ecke unten rechts größer oder kleiner ziehen.</span>
        <span v-for="c in chips" :key="`${c.dimension}:${c.key}`" class="inline-flex h-6 items-center gap-1 rounded-full border bg-muted/50 pr-1 pl-2.5 text-foreground">
          <span class="max-w-56 truncate">{{ c.label }}</span>
          <button type="button" class="flex size-4 items-center justify-center rounded-full hover:bg-muted" :aria-label="`${c.label} aus dem Filter nehmen`" v-tooltip="`${c.label} aus dem Filter nehmen`" @click="store.toggleFilter(c.dimension, c.key)">
            <XIcon class="size-3" />
          </button>
        </span>
      </div>

      <div v-if="!store.view || !store.data" class="grid grid-cols-12 gap-3">
        <Skeleton v-for="i in 4" :key="i" class="col-span-6 h-36 rounded-xl lg:col-span-3" />
        <Skeleton class="col-span-12 h-72 rounded-xl lg:col-span-5" />
        <Skeleton class="col-span-12 h-72 rounded-xl lg:col-span-7" />
      </div>
      <template v-else>
        <UsageGrid />
        <div v-if="!store.view.tiles.length" class="flex flex-col items-center gap-3 rounded-xl border border-dashed py-12 text-sm text-muted-foreground">
          Diese Ansicht hat noch keine Kacheln.
          <Button variant="outline" @click="catalog = true"><PlusIcon data-icon="inline-start" />Kachel hinzufügen</Button>
        </div>
      </template>
    </div>
    <TileCatalog v-model:open="catalog" />
  </div>
</template>
