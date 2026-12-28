<script setup lang="ts">
import { BookmarkIcon, ImageIcon, MessageSquareTextIcon, SearchIcon } from '@lucide/vue'
import { ListboxContent, ListboxFilter, ListboxItem, ListboxRoot } from 'reka-ui'
import { computed, nextTick, ref, watch } from 'vue'
import type { ChatItem } from '@shared/chat'
import { searchTerms } from '@shared/utils'
import SegmentedControl from '@/components/common/SegmentedControl.vue'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useMatchHighlight } from '@/composables/useMatchHighlight'
import { formatClock, formatDay, sameDay } from '@/lib/format'
import { currentPrompts, promptPreview } from '@/lib/prompt-history'
import { containsTerms, searchText } from '@/lib/search'
import BookmarkList from './BookmarkList.vue'

/**
 * The prompts the user sent in the chat, in the header: one picked glides the chat to it, so a long
 * chat needs no scrolling back by hand. Only those the agent still knows, below the last `/clear`;
 * newest first, numbered as they came. The field searches their whole texts, and a match further in
 * than the line shows brings that part of it into the line. The one the user is reading at (`here`,
 * asked when the list opens) is marked and has the highlight, so the list shows where the view stands.
 * Beside them the bookmarks, of this chat and the others (BookmarkList).
 */
const props = defineProps<{ items: readonly ChatItem[]; sessionId: string; here?: () => string | null }>()
const emit = defineEmits<{ jump: [id: string] }>()

const open = ref(false)
const query = ref('')
const terms = computed(() => searchTerms(query.value))

const prompts = computed(() => currentPrompts(props.items))
const cleared = computed(() => props.items.some((i) => i.kind === 'notice' && !!i.cleared && !i.parentId))

const shortDay = new Intl.DateTimeFormat('de', { day: 'numeric', month: 'short' })
/** When, as short as it gets: the clock today, a day before that. */
function when(ts: number, now: number): string {
  if (sameDay(ts, now)) return formatClock(ts)
  return formatDay(ts, now) === 'Gestern' ? 'Gestern' : shortDay.format(ts)
}

/** Newest first; folded for the search once per change of the prompts, not per key typed. */
const all = computed(() => {
  if (!open.value) return []
  const now = Date.now()
  return prompts.value
    .map((p, i) => ({ item: p, n: i + 1, search: searchText(p.text), images: p.images?.length ?? 0, when: when(p.ts, now) }))
    .reverse()
})
const rows = computed(() => {
  const t = terms.value
  return all.value.filter((r) => containsTerms(r.search, t)).map((r) => ({ ...r, text: promptPreview(r.item, undefined, t) }))
})

const current = ref<string | null>(null)
// ListboxRoot is generic, so InstanceType can't describe it: only what is used here.
const listbox = ref<{ highlightFirstItem: () => void; highlightItem: (value: string) => void } | null>(null)
const results = ref<{ $el: HTMLElement } | null>(null)
useMatchHighlight(
  () => (open.value ? (results.value?.$el ?? null) : null),
  () => terms.value,
)

// A new opening starts without the last search, at the prompt in view.
watch(open, (now) => {
  if (!now) return
  query.value = ''
  current.value = props.here?.() ?? null
})
// Highlighted (and scrolled to, in a long list) once the list is there: the popover mounts it later.
watch(listbox, (list) => {
  const id = current.value
  if (list && id) void nextTick(() => list.highlightItem(id))
})
// Typing narrows the list: Enter takes the newest prompt that matches.
watch(terms, () => void nextTick(() => listbox.value?.highlightFirstItem()))

function choose(id: string): void {
  open.value = false
  emit('jump', id)
}

const TABS = [
  { value: 'prompts', label: 'Prompts' },
  { value: 'bookmarks', label: 'Lesezeichen' },
] as const
/** Stays as it was left: whoever works with bookmarks opens them again. */
const tab = ref<(typeof TABS)[number]['value']>('prompts')
const label = 'Gesendete Prompts und Lesezeichen'
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button variant="ghost" size="icon-sm" :aria-label="label" v-tooltip.bottom="label">
        <MessageSquareTextIcon />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" class="w-96 gap-0 p-0">
      <div class="flex items-center gap-2 border-b px-2 py-1.5 text-xs text-muted-foreground">
        <SegmentedControl v-model="tab" :options="TABS" size="sm" aria-label="Was die Liste zeigt">
          <template #option="{ option }">
            <component :is="option.value === 'prompts' ? MessageSquareTextIcon : BookmarkIcon" class="size-3" />
            {{ option.label }}
          </template>
        </SegmentedControl>
        <template v-if="tab === 'prompts'">
          <span v-if="cleared" class="truncate">seit „Kontext geleert“</span>
          <span v-if="prompts.length" class="mr-1 ml-auto tabular-nums">
            <template v-if="terms.length">{{ rows.length }} von </template>{{ prompts.length }}
          </span>
        </template>
      </div>
      <BookmarkList v-if="tab === 'bookmarks'" :session-id="sessionId" @jump="emit('jump', $event)" @done="open = false" />
      <ListboxRoot v-else ref="listbox" :model-value="current ?? undefined" highlight-on-hover class="flex min-h-0 flex-col">
        <div v-if="prompts.length" class="flex items-center gap-2 border-b px-3">
          <SearchIcon class="size-4 shrink-0 text-muted-foreground" />
          <ListboxFilter
            v-model="query"
            auto-focus
            placeholder="Prompts durchsuchen"
            aria-label="Prompts durchsuchen"
            spellcheck="false"
            class="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ListboxContent ref="results" class="max-h-96 overflow-y-auto p-1 outline-none">
          <ListboxItem
            v-for="row in rows"
            :key="row.item.id"
            :value="row.item.id"
            class="group flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
            @select.prevent="choose(row.item.id)"
          >
            <span
              data-match-skip
              class="mt-px w-5 shrink-0 text-right text-2xs text-muted-foreground tabular-nums group-data-[state=checked]:font-semibold group-data-[state=checked]:text-primary"
            >
              {{ row.n }}
            </span>
            <span class="line-clamp-2 min-w-0 flex-1 text-3sm leading-snug wrap-anywhere">{{ row.text }}</span>
            <span data-match-skip class="mt-px flex shrink-0 items-center gap-1 text-2xs text-muted-foreground tabular-nums">
              <ImageIcon v-if="row.images" class="size-3" />
              {{ row.when }}
            </span>
          </ListboxItem>
          <p v-if="prompts.length && !rows.length" class="px-2 py-4 text-center text-3sm text-muted-foreground">
            Kein Prompt passt zu „{{ query.trim() }}“
          </p>
          <p v-else-if="!prompts.length" class="px-2 py-4 text-center text-3sm text-muted-foreground">
            {{ cleared ? 'Seit dem Leeren des Kontexts noch kein Prompt' : 'Noch kein Prompt gesendet' }}
          </p>
        </ListboxContent>
      </ListboxRoot>
    </PopoverContent>
  </Popover>
</template>
