<script setup lang="ts">
import { RotateCwIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import type { TurnItem, UserItem } from '@shared/chat'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useChatChanges } from '@/composables/useChatChanges'
import { attempt } from '@/lib/errors'
import { formatDuration, formatTokens } from '@/lib/format'
import { useDevicesStore } from '@/stores/devices'
import { useProvidersStore } from '@/stores/providers'
import { useSessionsStore } from '@/stores/sessions'

/**
 * The end of a turn: how long it took and the tokens, and the model where it differs from the turn
 * before (`showModel`). No price: the CLIs report what the API would charge, which isn't what a
 * subscription costs. What its prompt changed in the files (Nexa's checkpoints) opens those changes.
 * A failed turn at the chat's end offers to send its prompt once more.
 */
const props = defineProps<{ item: TurnItem; showModel?: boolean }>()
const providers = useProvidersStore()
const changes = useChatChanges()
const sessions = useSessionsStore()
const devices = useDevicesStore()

const parts = computed(() => {
  const t = props.item
  const out: string[] = []
  if (t.status === 'interrupted') out.push('Abgebrochen')
  else if (t.status === 'error') out.push('Fehlgeschlagen')
  if (props.showModel && t.model) out.push(providers.models[t.provider]?.find((m) => m.id === t.model)?.label ?? t.model)
  if (t.durationMs) out.push(formatDuration(t.durationMs))
  if (t.inputTokens || t.outputTokens) out.push(`${formatTokens(t.inputTokens ?? 0)} ein · ${formatTokens(t.outputTokens ?? 0)} aus`)
  return out
})

const files = computed(() => {
  const n = props.item.fileChanges?.files ?? 0
  return n === 1 ? '1 Datei' : `${n} Dateien`
})

/**
 * The prompt that started the failed turn, while sending it again is the next step: the turn is the
 * last thing the main thread said, the agent rests, and this device may prompt the chat. Not at a
 * limit (LimitBanner has the ways on), nor for another device's pictures, which are files there.
 */
const retry = computed<UserItem | null>(() => {
  const turn = props.item
  if (turn.status !== 'error' || !turn.error || turn.limit || turn.parentId) return null
  const id = sessions.activeId
  const items = sessions.activeChat?.items
  if (!id || !items || !devices.can(sessions.device, 'prompt')) return null
  const status = sessions.runtime(id).status
  if (status === 'running' || status === 'starting' || status === 'waiting') return null
  const at = items.findLastIndex((i) => !i.parentId && (i.kind === 'turn' || i.kind === 'user'))
  if (items[at]?.id !== turn.id) return null
  let prompt: UserItem | null = null
  for (let i = at - 1; i >= 0; i--) {
    const item = items[i]!
    if (item.parentId) continue
    if (item.kind === 'turn') break
    // The first of the turn's prompts, the one that started it; those that joined it ran along.
    if (item.kind === 'user' && !item.handoff && !item.afterShell) prompt = item
  }
  if (!prompt || (!prompt.text.trim() && !prompt.images?.length)) return null
  return sessions.device && prompt.images?.length ? null : prompt
})

const sending = ref(false)
async function sendAgain(): Promise<void> {
  const prompt = retry.value
  const id = sessions.activeId
  if (!prompt || !id || sending.value) return
  sending.value = true
  await attempt(() => sessions.send(id, { text: prompt.text, images: prompt.images ?? [] }), 'Senden fehlgeschlagen')
  sending.value = false
}
</script>

<template>
  <div class="flex flex-col gap-1 pt-2 pb-5">
    <div v-if="item.error" class="rounded-lg bg-destructive/10 px-3 py-2 text-[0.82rem] text-destructive">
      <p class="selectable">{{ item.error }}</p>
      <div v-if="retry" class="mt-2 flex">
        <Button variant="outline" size="xs" :disabled="sending" v-tooltip="'Schickt den Prompt dieses Turns noch einmal'" @click="sendAgain">
          <Spinner v-if="sending" data-icon="inline-start" />
          <RotateCwIcon v-else data-icon="inline-start" />
          Erneut senden
        </Button>
      </div>
    </div>
    <div v-if="parts.length || item.fileChanges" class="flex flex-wrap items-center gap-x-1.5 text-[0.72rem] text-muted-foreground/80 tabular-nums">
      <span v-if="parts.length">{{ parts.join(' · ') }}</span>
      <template v-if="item.fileChanges">
        <span v-if="parts.length" aria-hidden="true">·</span>
        <button
          type="button"
          class="rounded-sm outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none"
          :disabled="!changes"
          v-tooltip="'Was der Prompt an den Dateien geändert hat'"
          @click="changes?.show({ turnId: item.id })"
        >
          {{ files }}
          <span class="text-(--syn-green)">+{{ item.fileChanges.insertions }}</span>
          <span class="ml-1 text-(--syn-red)">−{{ item.fileChanges.deletions }}</span>
        </button>
      </template>
    </div>
  </div>
</template>
