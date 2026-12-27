<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { PROVIDERS } from '@shared/providers'
import type { TileConfig } from '@shared/usage-dashboard'
import type { SourceNode, UsageContext } from '@shared/usage-stats'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { useChatActions } from '@/composables/useChatActions'
import { useVisibleInterval } from '@/composables/useVisibleInterval'
import { formatRelative } from '@/lib/format'
import { formatMetric, formatShare } from '@/lib/usage-metrics'
import { categoryColor } from '@/lib/usage-tiles'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'
import BasisMark from './BasisMark.vue'
import SourceTree from './SourceTree.vue'

/**
 * What the context of a chat holds now, kept apart from what the turns used over time and from the
 * account's limits: its fill by source (what the CLI counts itself as measured, the messages and
 * calls estimated from their texts), the room left and the reserve for compacting.
 */
const props = defineProps<{ tile: TileConfig }>()
const store = useUsageDashboardStore()
const sessions = useSessionsStore(null)
const ui = useUiStore()
const actions = useChatActions(null)

const RECENT = 25
const RELOAD_MS = 60_000

const recent = computed(() => [...sessions.all].filter((m) => !m.archived).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT))
/** The tile's chat; without one the chat opened last, or the one that changed last. */
const chatId = computed(() => props.tile.chat ?? sessions.activeId ?? recent.value[0]?.id ?? null)
const meta = computed(() => sessions.all.find((m) => m.id === chatId.value) ?? null)

const context = shallowRef<UsageContext | null>(null)
const loading = ref(false)
const failed = ref(false)
let request = 0

async function load(): Promise<void> {
  const id = chatId.value
  if (!id) {
    context.value = null
    return
  }
  const mine = ++request
  loading.value = true
  try {
    const next = await window.api.usage.context(id)
    if (mine !== request) return
    context.value = next
    failed.value = false
  } catch {
    if (mine === request) failed.value = true
  } finally {
    if (mine === request) loading.value = false
  }
}

watch(chatId, () => {
  context.value = null
  void load()
}, { immediate: true })
// A turn ended, a compaction ran: the chat's meta changes with it.
watch(() => meta.value?.updatedAt, (now, before) => {
  if (before !== undefined && now !== before) void load()
})
useVisibleInterval(() => void load(), RELOAD_MS)

const used = computed(() => context.value?.used ?? 0)
const windowSize = computed(() => context.value?.window ?? 0)
const fill = computed(() => (windowSize.value > 0 ? (used.value / windowSize.value) * 100 : null))
const segments = computed(() => {
  const c = context.value
  if (!c || !c.window) return []
  return c.nodes.map((n) => ({ id: n.id, label: n.label, width: (n.tokens / c.window) * 100, color: categoryColor(n.id), tokens: n.tokens }))
})
const bufferWidth = computed(() => (context.value?.buffer && windowSize.value ? (context.value.buffer / windowSize.value) * 100 : 0))

const sourceText = computed(() => {
  const c = context.value
  if (!c) return ''
  switch (c.source) {
    case 'live':
      return `Gerade von ${PROVIDERS[c.provider].short} gezählt`
    case 'turn':
      return `Stand Ende des letzten Turns, ${formatRelative(c.at)}`
    case 'estimate':
      return 'Nur der Gesamtwert ist gezählt'
  }
})
const totalBasis = computed(() => (context.value?.source === 'estimate' ? 'estimated' : 'measured'))

function choose(value: unknown): void {
  store.updateTile(props.tile.id, { chat: value === 'auto' || typeof value !== 'string' ? undefined : value })
}

async function open(item: NonNullable<SourceNode['item']>): Promise<void> {
  await actions.open(item.sessionId)
  ui.promptRequest = { sessionId: item.sessionId, promptId: item.promptId ?? item.itemId, at: Date.now() }
}
</script>

<template>
  <div class="@container flex min-h-0 flex-1 flex-col gap-2.5">
    <Select :model-value="tile.chat ?? 'auto'" @update:model-value="choose">
      <SelectTrigger size="sm" class="h-7 w-full min-w-0 text-xs" aria-label="Chat">
        <SelectValue>
          <span class="truncate">{{ tile.chat ? (meta?.title ?? 'Gelöschter Chat') : `Zuletzt geöffnet: ${meta?.title ?? '–'}` }}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">Zuletzt geöffneter Chat</SelectItem>
        <SelectSeparator />
        <SelectItem v-for="m in recent" :key="m.id" :value="m.id">{{ m.title }}</SelectItem>
      </SelectContent>
    </Select>

    <p v-if="!chatId" class="m-auto text-sm text-muted-foreground">Noch kein Chat.</p>
    <div v-else-if="!context" class="m-auto flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner v-if="loading" class="size-4" />
      <template v-else>{{ failed ? 'Kontext ließ sich nicht lesen.' : 'In diesem Chat lief noch keine CLI.' }}</template>
    </div>
    <template v-else>
      <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span class="text-2xl font-semibold tracking-tight tabular-nums">{{ formatShare(fill) }}</span>
        <span class="text-sm text-muted-foreground tabular-nums">{{ formatMetric('tokens', used) }} von {{ formatMetric('tokens', windowSize) }}</span>
        <BasisMark :basis="totalBasis" always />
        <span class="ml-auto text-xs text-muted-foreground">{{ sourceText }}</span>
      </div>
      <div class="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img" :aria-label="`Kontext zu ${formatShare(fill)} belegt`">
        <span
          v-for="s in segments"
          :key="s.id"
          v-tooltip="`${s.label}: ${formatMetric('tokens', s.tokens)} (${formatShare(s.width)} des Fensters)`"
          class="h-full border-r border-card last:border-r-0"
          :style="{ width: `${s.width}%`, background: s.color }"
        />
        <span
          v-if="bufferWidth > 0"
          v-tooltip="'Reserve fürs Komprimieren: diesen Teil hält die CLI frei.'"
          class="ml-auto h-full bg-[repeating-linear-gradient(135deg,var(--muted-foreground)_0_2px,transparent_2px_5px)] opacity-40"
          :style="{ width: `${bufferWidth}%` }"
        />
      </div>
      <div class="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
        <span>Frei: {{ formatMetric('tokens', context.free ?? Math.max(0, windowSize - used - (context.buffer ?? 0))) }}</span>
        <span v-if="context.buffer">Reserve: {{ formatMetric('tokens', context.buffer) }}</span>
        <span v-if="context.compactAt">Komprimiert ab {{ formatMetric('tokens', context.compactAt) }}</span>
      </div>
      <div class="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <SourceTree v-if="context.nodes.length" :nodes="context.nodes" :total="windowSize" :percent="store.view?.mode === 'percent'" @open="open" />
        <p v-else class="py-4 text-center text-xs text-muted-foreground">Die CLI nennt keine Aufteilung.</p>
      </div>
    </template>
  </div>
</template>
