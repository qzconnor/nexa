<script setup lang="ts">
import { ChevronDownIcon, FilterIcon, SearchIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import { PROVIDER_IDS } from '@shared/chat'
import { DIMENSIONS, type Dimension } from '@shared/usage-dashboard'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { compactNumber, DIMENSION_LABELS, dimensionKey, filterCount } from '@/lib/usage-metrics'
import { FILTER_KEYS } from '@/lib/usage-tiles'
import { cn } from '@/lib/utils'
import { useProvidersStore } from '@/stores/providers'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'

/**
 * The view's filter: providers, accounts, models, projects and chats with what they used in the
 * stretch (unfiltered); nothing chosen in a group, all of it counts.
 */
const store = useUsageDashboardStore()
const providers = useProvidersStore()

const MAX_CHATS = 40
const query = ref('')
const section = ref<Dimension>('provider')

const count = computed(() => (store.view ? filterCount(store.view.filter) : 0))

/** The values of each dimension in the stretch, with their tokens, the largest first. */
const options = computed(() => {
  const out = {} as Record<Dimension, { key: string; label: string; tokens: number }[]>
  for (const d of DIMENSIONS) {
    const totals = new Map<string, number>()
    if (d === 'provider') for (const id of PROVIDER_IDS) if (providers.enabled.includes(id)) totals.set(id, 0)
    for (const r of store.allRecords) {
      const key = dimensionKey(r, d)
      totals.set(key, (totals.get(key) ?? 0) + r.input + r.output)
    }
    // Chosen before but not in this stretch: still there to be taken out.
    for (const key of (store.view?.filter[FILTER_KEYS[d]] as string[] | undefined) ?? []) if (!totals.has(key)) totals.set(key, 0)
    out[d] = [...totals].map(([key, tokens]) => ({ key, label: store.names(d, key), tokens })).sort((a, b) => b.tokens - a.tokens)
  }
  return out
})

const chosen = (d: Dimension) => (store.view?.filter[FILTER_KEYS[d]] as string[] | undefined) ?? []
const shown = computed(() => {
  const list = options.value[section.value]
  const q = query.value.trim().toLowerCase()
  const found = q ? list.filter((o) => o.label.toLowerCase().includes(q)) : list
  return section.value === 'chat' ? found.slice(0, MAX_CHATS) : found
})
</script>

<template>
  <Popover>
    <PopoverTrigger as-child>
      <Button variant="outline" :class="cn('gap-2', count && 'border-primary/50')">
        <FilterIcon data-icon="inline-start" />
        Filter
        <span v-if="count" class="rounded-full bg-primary px-1.5 text-[0.7rem] leading-4 text-primary-foreground tabular-nums">{{ count }}</span>
        <ChevronDownIcon class="size-3.5 opacity-60" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" class="flex w-[min(30rem,calc(100vw-2rem))] gap-3 p-2">
      <nav class="flex w-32 shrink-0 flex-col gap-0.5">
        <button
          v-for="d in DIMENSIONS"
          :key="d"
          type="button"
          :class="cn('flex items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', section === d && 'bg-muted font-medium')"
          @click="(section = d), (query = '')"
        >
          {{ DIMENSION_LABELS[d] }}
          <span v-if="chosen(d).length" class="text-xs text-muted-foreground tabular-nums">{{ chosen(d).length }}</span>
        </button>
        <Button v-if="count" variant="ghost" size="sm" class="mt-auto justify-start text-muted-foreground" @click="store.clearFilter()">Alle zurücksetzen</Button>
      </nav>
      <div class="flex min-w-0 flex-1 flex-col gap-1.5 border-l pl-3">
        <div v-if="options[section].length > 8" class="relative">
          <SearchIcon class="absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input v-model="query" placeholder="Suchen …" class="h-8 pl-7" />
        </div>
        <div class="flex max-h-72 flex-col overflow-y-auto">
          <label v-for="o in shown" :key="o.key" class="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted/60">
            <Checkbox :model-value="chosen(section).includes(o.key)" @update:model-value="store.toggleFilter(section, o.key)" />
            <span class="min-w-0 flex-1 truncate">{{ o.label }}</span>
            <span class="shrink-0 text-xs text-muted-foreground tabular-nums">{{ o.tokens ? compactNumber(o.tokens) : '' }}</span>
          </label>
          <p v-if="!shown.length" class="px-1.5 py-3 text-sm text-muted-foreground">Nichts im Zeitraum.</p>
        </div>
        <Button v-if="chosen(section).length" variant="ghost" size="sm" class="self-start text-muted-foreground" @click="store.clearFilter(section)">
          {{ DIMENSION_LABELS[section] }}: alle zeigen
        </Button>
      </div>
    </PopoverContent>
  </Popover>
</template>
