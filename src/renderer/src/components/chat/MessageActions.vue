<script setup lang="ts">
import { BookmarkIcon, CheckIcon, CopyIcon, EllipsisIcon, TextQuoteIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, ref } from 'vue'
import type { Bookmark } from '@shared/bookmarks'
import { buttonVariants } from '@/components/ui/button'
import { useBookmarks } from '@/composables/useBookmarks'
import { quoteMarkdown } from '@/lib/chat-menu'
import { cn } from '@/lib/utils'
import { useComposerStore } from '@/stores/composer'

/**
 * Beside a prompt or an answer: copying its text as it was written (markdown), quoting it into the
 * composer, what the message adds (the slot) and „…“, its menu of a right-click (MessageMenu, around
 * it). Shown on hover and while it has the keyboard.
 */
const props = defineProps<{
  text: string
  label: string
  /** The chat whose composer „Zitieren“ quotes into; without one, no quoting here. */
  quoteInto?: string
  /** „…“ for the menu around it: its way there for the keyboard, and for whoever doesn't think of a right-click. */
  more?: boolean
  /** The bookmark the message would be; without one it can't be marked. */
  bookmark?: Bookmark
}>()
defineSlots<{ default?(): unknown }>()

/** `<Button>`'s look on plain buttons: three beside every message, each of them two components otherwise. */
const BUTTON = cn(buttonVariants({ variant: 'ghost', size: 'icon-xs' }))

const composer = useComposerStore()
const bookmarks = useBookmarks()
const marked = computed(() => !!props.bookmark && !!bookmarks?.has(props.bookmark.itemId))
const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
async function copy(): Promise<void> {
  await navigator.clipboard.writeText(props.text)
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = false), 1200)
}
onBeforeUnmount(() => clearTimeout(timer))

function quote(): void {
  if (!props.quoteInto) return
  // As the menu quotes: on lines of its own, a quote that starts in the middle of a line is none.
  const before = composer.liveDraft(props.quoteInto)?.text ? '\n\n' : ''
  composer.insert(props.quoteInto, before + quoteMarkdown(props.text))
}

/** The menu opens where a right-click opens it, on the message around the bar: here, below the button. */
function openMenu(event: MouseEvent): void {
  const button = event.currentTarget as HTMLElement
  const box = button.getBoundingClientRect()
  button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left, clientY: box.bottom }))
}
</script>

<template>
  <span class="flex items-center gap-0.5 text-muted-foreground">
    <button v-if="text.trim()" type="button" data-slot="button" :class="BUTTON" :aria-label="label" v-tooltip="copied ? 'Kopiert' : label" @click="copy">
      <CheckIcon v-if="copied" />
      <CopyIcon v-else />
    </button>
    <button v-if="quoteInto && text.trim()" type="button" data-slot="button" :class="BUTTON" aria-label="Zitieren" v-tooltip="'Ins Eingabefeld zitieren'" @click="quote">
      <TextQuoteIcon />
    </button>
    <button
      v-if="bookmark && bookmarks?.enabled"
      type="button"
      data-slot="button"
      :class="BUTTON"
      aria-label="Lesezeichen"
      :aria-pressed="marked"
      v-tooltip="marked ? 'Lesezeichen entfernen' : 'Lesezeichen setzen'"
      @click="bookmarks.toggle(bookmark)"
    >
      <BookmarkIcon :class="marked ? 'fill-primary text-primary' : undefined" />
    </button>
    <slot />
    <button v-if="more" type="button" data-slot="button" :class="BUTTON" aria-label="Weitere Aktionen" aria-haspopup="menu" v-tooltip="'Weitere Aktionen'" @click="openMenu">
      <EllipsisIcon />
    </button>
  </span>
</template>
