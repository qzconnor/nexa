<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue'
import type { SessionMeta } from '@shared/types'
import { useChatActions } from '@/composables/useChatActions'
import { chatInitials } from '@/lib/chat-initials'
import { hideChatPreview, previewChat } from '@/lib/chat-preview'
import { STATE_LABELS } from '@/lib/chat-state'
import { cn } from '@/lib/utils'
import { useDevice } from '@/stores/device'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import SessionMark from './SessionMark.vue'

/** A chat in the narrow sidebar: its initials, its state on the corner; the card beside it says the rest. */
const props = defineProps<{ meta: SessionMeta }>()
const device = useDevice()
const sessions = useSessionsStore()
const ui = useUiStore()
const chat = useChatActions()
const state = computed(() => chat.state(props.meta.id))
const active = computed(() => sessions.activeId === props.meta.id && ui.view === 'chat')
onBeforeUnmount(hideChatPreview)
</script>

<template>
  <button
    type="button"
    :aria-label="[meta.title, state && STATE_LABELS[state]].filter(Boolean).join(', ')"
    :aria-current="active ? 'page' : undefined"
    :class="
      cn(
        'relative flex size-8 shrink-0 items-center justify-center rounded-lg text-[0.7rem] font-medium transition-colors hover:bg-sidebar-accent/60 hover:text-foreground',
        state || active ? 'text-foreground' : 'text-foreground/70',
        active && 'bg-sidebar-accent before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-primary',
      )
    "
    @click="chat.open(meta.id)"
    @mouseenter="previewChat($event.currentTarget as HTMLElement, device, meta.id)"
    @mouseleave="hideChatPreview"
  >
    {{ chatInitials(meta.title) }}
    <SessionMark v-if="state" :state="state" :provider="meta.provider" class="absolute -top-0.5 -right-0.5" />
  </button>
</template>
