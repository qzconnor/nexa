<script setup lang="ts">
import { BookmarkIcon, BookmarkXIcon, CopyIcon, LinkIcon, SquareDashedTextIcon, TextQuoteIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import type { Bookmark } from '@shared/bookmarks'
import type { ProviderId } from '@shared/chat'
import LazyContextMenu from '@/components/common/LazyContextMenu.vue'
import ProviderIcon from '@/components/common/ProviderIcon.vue'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { useBookmarks } from '@/composables/useBookmarks'
import { quoteMarkdown, readRightClick, wordsLabel } from '@/lib/chat-menu'
import { attempt } from '@/lib/errors'
import { useComposerStore } from '@/stores/composer'
import ChatMenuHeader from './ChatMenuHeader.vue'
import PathMenuItems from './PathMenuItems.vue'

/**
 * Right-click on a prompt or an answer: on top when it came and what it is, below what can be done with
 * it, last the files and folders it names (PathMenuItems). Text selected in it is copied or quoted on
 * its own and a link under the mouse copied, as this menu takes the place of the one a selection had
 * (main/window/edit-menu.ts). What only a prompt can do (edit, rewind) comes into the slot `actions`.
 * A prompt of pictures alone has no words to copy, quote or count: its pictures are counted instead.
 */
const props = defineProps<{
  text: string
  ts: number
  provider: ProviderId
  /** What it is, for the line under the time: „Prompt an Claude Code“, „Antwort von Codex“. */
  subject: string
  /** „Prompt kopieren“, „Antwort kopieren“. */
  copyLabel: string
  /** The chat whose composer a quote goes into; without one there is nothing to quote into. */
  sessionId?: string
  /** No menu (an answer still streaming, pictures with nothing to do): a right-click gets the one of the window. */
  disabled?: boolean
  /** Pictures it has. */
  images?: number
  /** The bookmark it would be; without one it can't be marked. */
  bookmark?: Bookmark
}>()
defineSlots<{ default(): unknown; actions?(): unknown }>()

const composer = useComposerStore()
const bookmarks = useBookmarks()
const marked = computed(() => !!props.bookmark && !!bookmarks?.has(props.bookmark.itemId))
const selection = ref('')
const link = ref<string | null>(null)
const pathSources = computed(() => [props.text])
const hasText = computed(() => !!props.text.trim())
const size = computed(() => (hasText.value || !props.images ? wordsLabel(props.text) : props.images === 1 ? '1 Bild' : `${props.images} Bilder`))

function capture(event: MouseEvent): void {
  const found = readRightClick(event)
  selection.value = found.selection
  link.value = found.link
}

const copy = (text: string) => void attempt(() => navigator.clipboard.writeText(text), 'Konnte nicht kopiert werden')

function quote(): void {
  if (!props.sessionId) return
  // On lines of its own: a quote that starts in the middle of a line is none.
  const before = composer.liveDraft(props.sessionId)?.text ? '\n\n' : ''
  composer.insert(props.sessionId, before + quoteMarkdown(selection.value || props.text))
}
</script>

<template>
  <LazyContextMenu :disabled="disabled" content-class="w-max max-w-[min(28rem,90vw)] min-w-60" @rightclick="capture">
    <slot />
    <template #menu>
      <ChatMenuHeader :ts="ts">
        <ProviderIcon :provider="provider" class="size-3.5 shrink-0 opacity-70" />
        <span class="truncate">{{ subject }} · {{ size }}</span>
      </ChatMenuHeader>
      <ContextMenuSeparator />
      <template v-if="hasText">
        <ContextMenuItem v-if="selection" @select="copy(selection)"><SquareDashedTextIcon /> Auswahl kopieren</ContextMenuItem>
        <ContextMenuItem @select="copy(text)"><CopyIcon /> {{ copyLabel }}</ContextMenuItem>
        <ContextMenuItem v-if="link" @select="copy(link)"><LinkIcon /> Link kopieren</ContextMenuItem>
        <ContextMenuItem v-if="sessionId" @select="quote"><TextQuoteIcon /> {{ selection ? 'Auswahl zitieren' : 'Zitieren' }}</ContextMenuItem>
        <ContextMenuItem v-if="bookmark && bookmarks?.enabled" @select="bookmarks.toggle(bookmark)">
          <component :is="marked ? BookmarkXIcon : BookmarkIcon" /> {{ marked ? 'Lesezeichen entfernen' : 'Lesezeichen setzen' }}
        </ContextMenuItem>
      </template>
      <template v-if="$slots.actions">
        <ContextMenuSeparator v-if="hasText" />
        <slot name="actions" />
      </template>
      <PathMenuItems :sources="pathSources" />
    </template>
  </LazyContextMenu>
</template>
