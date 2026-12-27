<script setup lang="ts">
import { ChevronRightIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import type { TileConfig } from '@shared/usage-dashboard'
import { buildSourceTree, categoryLabel, SOURCE_CATEGORIES, SOURCE_SEPARATOR, sourceKey, sourcePath } from '@shared/usage-sources'
import type { SourceNode } from '@shared/usage-stats'
import { useChatActions } from '@/composables/useChatActions'
import { formatMetric, formatShare, METRICS, sourceEntries } from '@/lib/usage-metrics'
import { categoryColor } from '@/lib/usage-tiles'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'
import BasisMark from './BasisMark.vue'
import SourceTree from './SourceTree.vue'

/**
 * Where the tokens of the stretch came from: messages, tools, files, system prompts, memories and
 * skills, each level opening the next down to the single call. The totals are the CLIs' counts; how
 * they split by source is estimated from the texts (each item weighs by how often the requests read
 * it). Categories switch off by their chip; a row narrows the tree to itself.
 */
const props = defineProps<{ tile: TileConfig }>()
const store = useUsageDashboardStore()
const ui = useUiStore()
const actions = useChatActions(null)

const hidden = computed(() => props.tile.hidden ?? [])
/** The path the tree is narrowed to; empty: everything. */
const focus = ref<string[]>([])

const all = computed(() => buildSourceTree(sourceEntries(store.records)))
const allTotal = computed(() => all.value.reduce((sum, n) => sum + n.tokens, 0))
// The categories are the tree's first level: without some of them, the rest is as in the whole tree.
const shown = computed(() => (hidden.value.length ? all.value.filter((n) => !hidden.value.includes(n.id)) : all.value))

const nodes = computed<SourceNode[]>(() => {
  let list: SourceNode[] = shown.value
  for (let i = 0; i < focus.value.length; i++) {
    const id = sourceKey(focus.value.slice(0, i + 1))
    const node = list.find((n) => n.id === id)
    if (!node) return []
    list = i === focus.value.length - 1 ? [node] : (node.children ?? [])
  }
  return list
})
const total = computed(() => nodes.value.reduce((sum, n) => sum + n.tokens, 0))

const categories = computed(() =>
  SOURCE_CATEGORIES.map((c) => {
    const tokens = all.value.find((n) => n.id === c.id)?.tokens ?? 0
    return { ...c, tokens, share: allTotal.value > 0 ? (tokens / allTotal.value) * 100 : null, off: hidden.value.includes(c.id) }
  }).filter((c) => c.tokens > 0 || c.off),
)

function toggleCategory(id: string): void {
  const next = hidden.value.includes(id) ? hidden.value.filter((c) => c !== id) : [...hidden.value, id]
  store.updateTile(props.tile.id, { hidden: next })
  if (focus.value[0] === id) focus.value = []
}

async function loadItems(node: SourceNode): Promise<SourceNode[]> {
  const range = store.range
  if (!range || !store.view) return []
  const path = sourcePath(node.id)
  const items = await window.api.usage.sourceItems({ ...range, filter: JSON.parse(JSON.stringify(store.view.filter)), path, limit: 50 })
  return items.map((item) => ({
    id: `${node.id}${SOURCE_SEPARATOR}#${item.sessionId}/${item.itemId}`,
    // An item one level further down than asked for says where.
    label: item.path.length > path.length ? `${item.path.slice(path.length).join(' › ')}: ${item.label}` : item.label,
    tokens: item.tokens,
    basis: 'estimated' as const,
    item: { sessionId: item.sessionId, itemId: item.itemId, promptId: item.promptId, ts: item.ts },
  }))
}

async function open(item: NonNullable<SourceNode['item']>): Promise<void> {
  await actions.open(item.sessionId)
  ui.promptRequest = { sessionId: item.sessionId, promptId: item.promptId ?? item.itemId, at: Date.now() }
}

const crumbs = computed(() => focus.value.map((part, i) => ({ label: i === 0 ? categoryLabel(part) : part, path: focus.value.slice(0, i + 1) })))
const percent = computed(() => store.view?.mode === 'percent')
</script>

<template>
  <div class="@container flex min-h-0 flex-1 flex-col gap-2">
    <div class="flex flex-wrap items-center gap-1.5">
      <button
        v-for="c in categories"
        :key="c.id"
        type="button"
        :aria-pressed="!c.off"
        v-tooltip="c.off ? `${c.label} wieder zeigen` : `${c.label} ausblenden`"
        :class="
          cn(
            'inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-xs transition-colors',
            c.off ? 'border-dashed text-muted-foreground line-through decoration-muted-foreground/60' : 'bg-muted/50 hover:bg-muted',
          )
        "
        @click="toggleCategory(c.id)"
      >
        <span class="size-2 rounded-sm" :style="{ background: c.off ? 'transparent' : categoryColor(c.id), border: c.off ? `1px solid ${categoryColor(c.id)}` : undefined }" />
        {{ c.label }}
        <span class="text-muted-foreground tabular-nums">{{ formatShare(c.share) }}</span>
      </button>
    </div>
    <div class="flex min-h-5 items-center gap-1 text-xs text-muted-foreground">
      <template v-if="crumbs.length">
        <button type="button" class="hover:text-foreground hover:underline" @click="focus = []">Alle Quellen</button>
        <template v-for="(c, i) in crumbs" :key="c.label">
          <ChevronRightIcon class="size-3" />
          <button v-if="i < crumbs.length - 1" type="button" class="truncate hover:text-foreground hover:underline" @click="focus = c.path">{{ c.label }}</button>
          <span v-else class="truncate text-foreground">{{ c.label }}</span>
        </template>
      </template>
      <template v-else>
        <span class="tabular-nums">{{ formatMetric('tokens', total) }} Tokens</span>
        <BasisMark :basis="METRICS.tokens.basis(store.records)" always />
        <span>· Aufteilung</span>
        <BasisMark basis="estimated" />
      </template>
    </div>
    <div class="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
      <SourceTree v-if="nodes.length" :nodes="nodes" :total="total" :percent="percent" :load-items="loadItems" focusable @focus="focus = sourcePath($event.id)" @open="open" />
      <p v-else class="py-6 text-center text-sm text-muted-foreground">{{ store.records.length ? 'Alle Quellen ausgeblendet.' : 'Keine Turns im Zeitraum.' }}</p>
    </div>
  </div>
</template>
