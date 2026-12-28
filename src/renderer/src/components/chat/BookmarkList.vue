<script setup lang="ts">
import { SearchIcon, XIcon } from '@lucide/vue'
import { ListboxContent, ListboxFilter, ListboxItem, ListboxRoot } from 'reka-ui'
import { computed, ref } from 'vue'
import type { Bookmark } from '@shared/bookmarks'
import { providerName } from '@shared/providers'
import { searchTerms } from '@shared/utils'
import { useChatActions } from '@/composables/useChatActions'
import { useMatchHighlight } from '@/composables/useMatchHighlight'
import { attempt } from '@/lib/errors'
import { formatClock, formatDay, sameDay } from '@/lib/format'
import { containsTerms, searchText } from '@/lib/search'
import { chatKey } from '@/lib/session-tree'
import { useDevice } from '@/stores/device'
import { useDevicesStore } from '@/stores/devices'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import type { SessionMeta } from '@shared/types'

/** The bookmarks: this chat's first, then those of the other chats of all devices shown, which open there. */
const props = defineProps<{ sessionId: string }>()
const emit = defineEmits<{ jump: [id: string]; done: [] }>()
const ui = useUiStore()
const devices = useDevicesStore()
const device = useDevice()

const query = ref('')
const terms = computed(() => searchTerms(query.value))
const now = Date.now()

interface Row {
  key: string
  device: string | null
  meta: SessionMeta
  bookmark: Bookmark
  search: string
}
interface Group {
  key: string
  title: string
  rows: Row[]
}

const groups = computed<Group[]>(() => {
  const here = chatKey(device, props.sessionId)
  return [null, ...devices.devices.filter((d) => d.state === 'ready').map((d) => d.id)]
    .flatMap((id) => useSessionsStore(id).metas.filter((m) => m.bookmarks?.length).map((meta) => ({ id, meta, key: chatKey(id, meta.id) })))
    .sort((a, b) => Number(b.key === here) - Number(a.key === here) || b.meta.updatedAt - a.meta.updatedAt)
    .map(({ id, meta, key }) => ({
      key,
      title: key === here ? 'Dieser Chat' : meta.title,
      rows: meta.bookmarks!
        .map((bookmark) => ({ key: `${key}\n${bookmark.itemId}`, device: id, meta, bookmark, search: searchText(bookmark.text, meta.title) }))
        .filter((row) => containsTerms(row.search, terms.value)),
    }))
    .filter((group) => group.rows.length)
})
const total = computed(() => groups.value.reduce((sum, group) => sum + group.rows.length, 0))

const shortDay = new Intl.DateTimeFormat('de', { day: 'numeric', month: 'short' })
const when = (ts: number) => (sameDay(ts, now) ? formatClock(ts) : formatDay(ts, now) === 'Gestern' ? 'Gestern' : shortDay.format(ts))

async function choose(row: Row): Promise<void> {
  emit('done')
  if (row.device === device && row.meta.id === props.sessionId) return emit('jump', row.bookmark.itemId)
  ui.promptRequest = { sessionId: row.meta.id, promptId: row.bookmark.itemId, at: Date.now() }
  await useChatActions(row.device).open(row.meta.id)
}

function remove(row: Row): void {
  const bookmarks = (row.meta.bookmarks ?? []).filter((b) => b.itemId !== row.bookmark.itemId).map((b) => ({ ...b }))
  void attempt(() => useSessionsStore(row.device).update(row.meta.id, { bookmarks }), 'Lesezeichen nicht entfernt')
}

const results = ref<{ $el: HTMLElement } | null>(null)
useMatchHighlight(
  () => results.value?.$el ?? null,
  () => terms.value,
)
</script>

<template>
  <ListboxRoot highlight-on-hover class="flex min-h-0 flex-col">
    <div v-if="total || terms.length" class="flex items-center gap-2 border-b px-3">
      <SearchIcon class="size-4 shrink-0 text-muted-foreground" />
      <ListboxFilter
        v-model="query"
        auto-focus
        placeholder="Lesezeichen durchsuchen"
        aria-label="Lesezeichen durchsuchen"
        spellcheck="false"
        class="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
    </div>
    <ListboxContent ref="results" class="max-h-96 overflow-y-auto p-1 outline-none">
      <template v-for="group in groups" :key="group.key">
        <p data-match-skip class="truncate px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">{{ group.title }}</p>
        <ListboxItem
          v-for="row in group.rows"
          :key="row.key"
          :value="row.key"
          class="group flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
          @select.prevent="choose(row)"
          @keydown.delete.prevent="remove(row)"
        >
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="line-clamp-2 text-3sm leading-snug wrap-anywhere">{{ row.bookmark.text }}</span>
            <span data-match-skip class="text-2xs text-muted-foreground">
              {{ row.bookmark.kind === 'prompt' ? 'Prompt' : `Antwort von ${providerName(row.meta.provider)}` }} · {{ when(row.bookmark.ts) }}
            </span>
          </span>
          <button
            v-if="devices.can(row.device, 'prompt')"
            type="button"
            tabindex="-1"
            class="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 hover:bg-background hover:text-foreground"
            aria-label="Lesezeichen entfernen"
            v-tooltip="'Lesezeichen entfernen'"
            @pointerdown.stop
            @pointerup.stop
            @click.stop.prevent="remove(row)"
          >
            <XIcon class="size-3" />
          </button>
        </ListboxItem>
      </template>
      <p v-if="!total" class="px-4 py-4 text-center text-3sm text-muted-foreground">
        {{ terms.length ? `Kein Lesezeichen passt zu „${query.trim()}“` : 'Noch keine Lesezeichen. An jeder Nachricht setzt das Lesezeichen-Symbol eins.' }}
      </p>
    </ListboxContent>
  </ListboxRoot>
</template>
