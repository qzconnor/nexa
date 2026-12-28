<script setup lang="ts">
import type { ProviderId } from '@shared/chat'
import ProviderIcon from '@/components/common/ProviderIcon.vue'
import { Spinner } from '@/components/ui/spinner'
import type { ChatState } from '@/lib/chat-state'

/** What a chat does, as one mark: the spinner, a dot for what wants a look, else its CLI. Said in words beside it. */
defineProps<{ state: ChatState; provider: ProviderId }>()
</script>

<template>
  <span class="flex size-3.5 shrink-0 items-center justify-center" aria-hidden="true">
    <Spinner v-if="state === 'running'" class="size-3 text-primary" />
    <span v-else-if="state === 'waiting'" class="pulse-ring size-2 rounded-full bg-warning" />
    <span v-else-if="state === 'unread'" class="size-2 rounded-full bg-primary" />
    <span v-else-if="state === 'error'" class="size-2 rounded-full bg-destructive" />
    <ProviderIcon v-else :provider="provider" class="size-3 opacity-60" />
  </span>
</template>
