<script setup lang="ts">
import { BookmarkIcon, MapIcon } from '@lucide/vue'
import { computed } from 'vue'
import { bookmarkText, type Bookmark } from '@shared/bookmarks'
import type { AssistantItem } from '@shared/chat'
import { providerName } from '@shared/providers'
import { useBookmarks } from '@/composables/useBookmarks'
import { useChatRefs } from '@/composables/useChatRefs'
import { cn } from '@/lib/utils'
import Markdown from './Markdown.vue'
import MessageActions from './MessageActions.vue'
import MessageMenu from './MessageMenu.vue'

/**
 * An answer of the agent; a note between its steps (`commentary`) smaller, a proposed plan (Codex's
 * plan mode) framed. Its own component, so that only it follows the streaming text, not the whole
 * timeline. Once complete, hovering copies or quotes it; a right-click (or „…“ there) tells when it came
 * and offers the rest (MessageMenu). Chats it names (`#Name`, `[Titel](nexa-chat:ID)`) are marked and
 * open with a click.
 */
const props = defineProps<{ item: AssistantItem; sessionId?: string }>()

const chatRefs = useChatRefs(() => props.sessionId)
/** Only an answer that may name a chat looks them up: the others don't render again when they change. */
const chats = computed(() => (chatRefs.enabled.value && /#|nexa-chat:/i.test(props.item.text) ? chatRefs.links : undefined))
const bookmarks = useBookmarks()
/** Only once complete, whose first words are its own; a subagent's thread is no place to jump to. */
const bookmark = computed<Bookmark | undefined>(() =>
  props.item.streaming || props.item.parentId || !props.item.text.trim() ? undefined : { itemId: props.item.id, kind: 'answer', text: bookmarkText(props.item.text), ts: props.item.ts },
)
const subject = computed(() => {
  const what = props.item.phase === 'plan' ? 'Plan' : props.item.phase === 'commentary' ? 'Notiz' : 'Antwort'
  return `${what} von ${providerName(props.item.provider)}`
})
const copyLabel = computed(() => (props.item.phase === 'plan' ? 'Plan kopieren' : 'Antwort kopieren'))
</script>

<template>
  <MessageMenu
    :text="item.text"
    :ts="item.ts"
    :provider="item.provider"
    :subject="subject"
    :copy-label="copyLabel"
    :session-id="sessionId"
    :disabled="item.streaming || !item.text.trim()"
    :bookmark="bookmark"
  >
    <!-- `data-message`: what a jump to a bookmark looks for and marks (main.css). -->
    <div
      :data-message="item.id"
      :class="
        cn(
          'group relative',
          item.phase === 'commentary' ? 'py-1.5 text-md text-foreground/85' : 'py-2.5',
          item.phase === 'plan' && 'my-2 rounded-lg border bg-card px-4',
        )
      "
    >
      <div v-if="item.phase === 'plan'" class="mb-1 flex items-center gap-1.5 text-3sm font-medium text-muted-foreground">
        <MapIcon class="size-3.5" />
        Plan
      </div>
      <BookmarkIcon v-if="bookmark && bookmarks?.has(item.id)" class="absolute top-0 right-0 size-3.5 fill-primary text-primary" role="img" aria-label="Lesezeichen" />
      <Markdown :text="item.text" :streaming="item.streaming" :chats="chats" @chat="chatRefs.open" />
      <!-- Over the top edge, where it takes no room from the answer. Only once complete, as its menu. -->
      <MessageActions
        v-if="!item.streaming && item.text.trim()"
        class="absolute -top-3 right-0 rounded-md border bg-card px-0.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100"
        :text="item.text"
        :label="copyLabel"
        :quote-into="sessionId"
        :bookmark="bookmark"
        more
      />
    </div>
  </MessageMenu>
</template>
