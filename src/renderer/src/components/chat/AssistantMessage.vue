<script setup lang="ts">
import { MapIcon } from '@lucide/vue'
import { computed } from 'vue'
import type { AssistantItem } from '@shared/chat'
import { useChatRefs } from '@/composables/useChatRefs'
import { cn } from '@/lib/utils'
import Markdown from './Markdown.vue'
import MessageActions from './MessageActions.vue'

/**
 * An answer of the agent; a note between its steps (`commentary`) smaller, a proposed plan (Codex's
 * plan mode) framed. Its own component, so that only it follows the streaming text, not the whole
 * timeline. Once complete, hovering shows when it came and copies it. Chats it names (`#Name`,
 * `[Titel](nexa-chat:ID)`) are marked and open with a click.
 */
const props = defineProps<{ item: AssistantItem; sessionId?: string }>()

const chatRefs = useChatRefs(() => props.sessionId)
/** Only an answer that may name a chat looks them up: the others don't render again when they change. */
const chats = computed(() => (chatRefs.enabled.value && /#|nexa-chat:/i.test(props.item.text) ? chatRefs.links : undefined))
</script>

<template>
  <div
    :class="
      cn(
        'group relative',
        item.phase === 'commentary' ? 'py-1.5 text-[0.92rem] text-foreground/85' : 'py-2.5',
        item.phase === 'plan' && 'my-2 rounded-lg border bg-card px-4',
      )
    "
  >
    <div v-if="item.phase === 'plan'" class="mb-1 flex items-center gap-1.5 text-[0.78rem] font-medium text-muted-foreground">
      <MapIcon class="size-3.5" />
      Plan
    </div>
    <Markdown :text="item.text" :streaming="item.streaming" :chats="chats" @chat="chatRefs.open" />
    <!-- Over the top edge, where it takes no room from the answer. -->
    <MessageActions
      v-if="!item.streaming && item.text.trim()"
      class="absolute -top-3 right-0 rounded-md border bg-card px-0.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100"
      :text="item.text"
      :ts="item.ts"
      :label="item.phase === 'plan' ? 'Plan kopieren' : 'Antwort kopieren'"
    />
  </div>
</template>
