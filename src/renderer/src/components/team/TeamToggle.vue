<script setup lang="ts">
import { UsersIcon } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { useChatActions } from '@/composables/useChatActions'
import { useShortcutKeys } from '@/lib/shortcut-keys'
import { helpersOf } from '@/lib/team'
import { cn } from '@/lib/utils'
import { useSessionsStore } from '@/stores/sessions'
import { useTeamPanelsStore } from '@/stores/team-panels'

/** The button in the chat's header that shows or hides its team: how many helpers it has, and a dot for what they do. */
const props = defineProps<{ sessionId: string }>()
const sessions = useSessionsStore()
const panels = useTeamPanelsStore()
const chat = useChatActions()
const { withKeys } = useShortcutKeys()

const helpers = computed(() => helpersOf(sessions.metas, props.sessionId))
const open = computed(() => panels.isOpen(props.sessionId))
const state = computed(() => chat.group(helpers.value))
/** What wants the user first, then that one works. */
const dot = computed(() => {
  if (state.value.signal === 'waiting') return { class: 'pulse-ring bg-warning', label: 'ein Helfer wartet auf dich' }
  if (state.value.signal === 'error') return { class: 'bg-destructive', label: 'ein Helfer ist fehlgeschlagen' }
  if (state.value.running) return { class: 'animate-pulse bg-primary', label: 'Helfer arbeiten' }
  return null
})
const label = computed(() => (open.value ? 'Team ausblenden' : 'Team zeigen'))
</script>

<template>
  <Button
    variant="ghost"
    :size="helpers.length ? 'sm' : 'icon-sm'"
    :class="cn('relative', helpers.length && 'gap-1 px-1.5', open && 'bg-muted')"
    :aria-label="[label, helpers.length ? `${helpers.length} Helfer` : '', dot?.label].filter(Boolean).join(', ')"
    :aria-pressed="open"
    v-tooltip.bottom="`${withKeys(label, 'team')}${dot ? `\n${dot.label[0]!.toUpperCase()}${dot.label.slice(1)}` : ''}`"
    @click="panels.toggle(sessionId)"
  >
    <UsersIcon />
    <span v-if="helpers.length" class="text-2xs tabular-nums">{{ helpers.length }}</span>
    <span v-if="dot && !open" aria-hidden="true" :class="cn('absolute top-1 right-1 size-1.5 rounded-full ring-2 ring-background', dot.class)" />
  </Button>
</template>
