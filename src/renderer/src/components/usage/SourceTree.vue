<script setup lang="ts">
import { ChevronRightIcon, CrosshairIcon, ExternalLinkIcon } from '@lucide/vue'
import { computed, ref, shallowReactive, watch } from 'vue'
import type { SourceNode } from '@shared/usage-stats'
import { Spinner } from '@/components/ui/spinner'
import { formatDateTime } from '@/lib/format'
import { formatMetric, formatShare } from '@/lib/usage-metrics'
import { categoryColor } from '@/lib/usage-tiles'
import { sourcePath } from '@shared/usage-sources'
import { cn } from '@/lib/utils'
import BasisMark from './BasisMark.vue'

/**
 * A tree of sources of tokens, each level opening the next, down to the single call or message: tokens
 * and share on every row. Below a level the tree doesn't split any further, `loadItems` brings the
 * single items (the largest first); an item opens its chat where it was.
 */
const props = defineProps<{
  nodes: readonly SourceNode[]
  total: number
  percent?: boolean
  loadItems?: (node: SourceNode) => Promise<SourceNode[]>
  /** Offers „Nur diese Quelle“ on the rows that have more below them. */
  focusable?: boolean
}>()
const emit = defineEmits<{ open: [item: NonNullable<SourceNode['item']>]; focus: [node: SourceNode] }>()

const ITEMS_LIMIT = 50

const opened = ref(new Set<string>())
const loaded = shallowReactive(new Map<string, SourceNode[] | 'loading' | 'error'>())

// Other records, other items: what was loaded for the old ones would be wrong.
watch(
  () => props.nodes,
  () => loaded.clear(),
)

type Row = { kind: 'node'; node: SourceNode; depth: number; expandable: boolean; open: boolean; root: string } | { kind: 'note'; id: string; depth: number; text: string; loading?: boolean }

const rows = computed<Row[]>(() => {
  const out: Row[] = []
  const walk = (list: readonly SourceNode[], depth: number) => {
    for (const node of list) {
      const expandable = !!node.children?.length || (!!props.loadItems && !node.item)
      const open = expandable && opened.value.has(node.id)
      out.push({ kind: 'node', node, depth, expandable, open, root: sourcePath(node.id)[0] ?? '' })
      if (!open) continue
      if (node.children?.length) {
        walk(node.children, depth + 1)
        continue
      }
      const items = loaded.get(node.id)
      if (items === 'loading') out.push({ kind: 'note', id: `${node.id}:note`, depth: depth + 1, text: 'Lädt …', loading: true })
      else if (items === 'error') out.push({ kind: 'note', id: `${node.id}:note`, depth: depth + 1, text: 'Ließ sich nicht laden.' })
      else if (items && !items.length) out.push({ kind: 'note', id: `${node.id}:note`, depth: depth + 1, text: 'Keine einzelnen Aufrufe: die CLI nennt diesen Teil nur als Ganzes.' })
      else if (items) {
        walk(items, depth + 1)
        if (items.length >= ITEMS_LIMIT) out.push({ kind: 'note', id: `${node.id}:more`, depth: depth + 1, text: `Die ${ITEMS_LIMIT} größten.` })
      }
    }
  }
  walk(props.nodes, 0)
  return out
})

async function toggle(node: SourceNode): Promise<void> {
  const next = new Set(opened.value)
  if (next.has(node.id)) {
    next.delete(node.id)
    opened.value = next
    return
  }
  next.add(node.id)
  opened.value = next
  if (node.children?.length || !props.loadItems || loaded.has(node.id)) return
  loaded.set(node.id, 'loading')
  try {
    loaded.set(node.id, await props.loadItems(node))
  } catch {
    loaded.set(node.id, 'error')
  }
}

function onRow(row: Extract<Row, { kind: 'node' }>): void {
  if (row.node.item) emit('open', row.node.item)
  else if (row.expandable) void toggle(row.node)
}

const share = (node: SourceNode) => (props.total > 0 ? (node.tokens / props.total) * 100 : null)
</script>

<template>
  <div role="tree" class="flex flex-col">
    <template v-for="row in rows" :key="row.kind === 'node' ? row.node.id : row.id">
      <div
        v-if="row.kind === 'node'"
        role="treeitem"
        :aria-expanded="row.expandable ? row.open : undefined"
        :class="cn('group/row flex min-h-7 items-center gap-1.5 rounded-md pr-1 text-sm hover:bg-muted/60', row.depth === 0 && 'font-medium')"
        :style="{ paddingLeft: `${row.depth * 14}px` }"
      >
        <button
          v-if="row.expandable"
          type="button"
          class="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
          :aria-label="row.open ? 'Zuklappen' : 'Aufklappen'" v-tooltip="row.open ? 'Zuklappen' : 'Aufklappen'"
          @click="toggle(row.node)"
        >
          <ChevronRightIcon :class="cn('size-3.5 transition-transform', row.open && 'rotate-90')" />
        </button>
        <span v-else class="size-5 shrink-0" />
        <span v-if="row.depth === 0" class="size-2 shrink-0 rounded-sm" :style="{ background: categoryColor(row.root) }" />
        <button
          type="button"
          :class="cn('flex min-w-0 flex-1 items-baseline gap-1.5 text-left', !row.expandable && !row.node.item && 'cursor-default')"
          v-tooltip="row.node.item ? `${row.node.label} · ${formatDateTime(row.node.item.ts)} · Im Chat öffnen` : row.node.label.length > 40 ? row.node.label : ''"
          @click="onRow(row)"
        >
          <span :class="cn('truncate', row.node.item && 'font-normal text-foreground/90')">{{ row.node.label }}</span>
          <span v-if="row.node.count && !row.node.item" class="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{{ row.node.count }}×</span>
          <ExternalLinkIcon v-if="row.node.item" class="size-3 shrink-0 self-center text-muted-foreground opacity-0 group-hover/row:opacity-100" />
        </button>
        <BasisMark compact :basis="row.node.basis" />
        <button
          v-if="focusable && row.node.children?.length"
          type="button"
          v-tooltip="'Nur diese Quelle zeigen'"
          class="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100"
          aria-label="Nur diese Quelle zeigen"
          @click="emit('focus', row.node)"
        >
          <CrosshairIcon class="size-3.5" />
        </button>
        <span class="hidden h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-muted @sm:block">
          <span class="block h-full rounded-full" :style="{ width: `${Math.min(100, share(row.node) ?? 0)}%`, background: categoryColor(row.root) }" />
        </span>
        <span class="w-16 shrink-0 text-right font-normal tabular-nums">
          {{ percent ? formatShare(share(row.node)) : formatMetric('tokens', row.node.tokens) }}
        </span>
        <span class="w-11 shrink-0 text-right text-xs font-normal text-muted-foreground tabular-nums">
          {{ percent ? formatMetric('tokens', row.node.tokens) : formatShare(share(row.node)) }}
        </span>
      </div>
      <div v-else class="flex min-h-7 items-center gap-1.5 text-xs text-muted-foreground" :style="{ paddingLeft: `${row.depth * 14 + 26}px` }">
        <Spinner v-if="row.loading" class="size-3" />
        {{ row.text }}
      </div>
    </template>
  </div>
</template>
