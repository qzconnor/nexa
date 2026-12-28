<script setup lang="ts">
import { BotIcon, CalendarClockIcon, FolderGit2Icon, FolderIcon, MonitorIcon, SquareArrowOutUpRightIcon, TagIcon, UserIcon } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import { computed, onBeforeUnmount, type Component } from 'vue'
import { PROVIDERS } from '@shared/providers'
import SessionMark from '@/components/layout/SessionMark.vue'
import { HoverCard, HoverCardContent } from '@/components/ui/hover-card'
import { useChatActions } from '@/composables/useChatActions'
import { chatPreview, hideChatPreview } from '@/lib/chat-preview'
import { backgroundText, STATE_LABELS } from '@/lib/chat-state'
import { formatRelative } from '@/lib/format'
import { useAccountsStore } from '@/stores/accounts'
import { useChatWindowsStore } from '@/stores/chat-windows'
import { useDevicesStore } from '@/stores/devices'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'

/**
 * What a chat's row in the sidebar has no room for: its whole title, its state in words, what was said
 * last, where it works and with what. Only to read, so the mouse passes through it to the rows.
 */
const devices = useDevicesStore()
const chatWindows = useChatWindowsStore()

const shown = computed(() => {
  if (!chatPreview.el) return null
  const { device, id } = chatPreview
  const sessions = useSessionsStore(device)
  const meta = sessions.get(id)
  if (!meta) return null
  const accounts = useAccountsStore(device)
  const runtime = sessions.runtime(id)
  const state = useChatActions(device).state(id)
  const background = backgroundText(runtime)
  const account = accounts.ofProvider(meta.provider).length > 1 ? accounts.get(accounts.sessionAccount(meta)) : undefined
  const deviceName = device ? devices.devices.find((d) => d.id === device)?.name : undefined
  const project = useProjectsStore(device).get(meta.projectId)?.name

  const facts: { icon: Component; text: string; detail?: string }[] = []
  if (project) facts.push({ icon: meta.worktree ? FolderGit2Icon : FolderIcon, text: project, detail: sessions.cwdOf(meta) ?? undefined })
  facts.push({ icon: BotIcon, text: [PROVIDERS[meta.provider].name, meta.model].filter(Boolean).join(' · ') })
  if (account) facts.push({ icon: UserIcon, text: account.name })
  if (deviceName) facts.push({ icon: MonitorIcon, text: `Auf ${deviceName}` })
  if (meta.tags?.length) facts.push({ icon: TagIcon, text: meta.tags.join(', ') })
  if (meta.scheduledTask) facts.push({ icon: CalendarClockIcon, text: `Geplante Aufgabe: ${meta.scheduledTask.name}` })
  if (!device && chatWindows.hasWindow(id)) facts.push({ icon: SquareArrowOutUpRightIcon, text: 'In eigenem Fenster' })

  return {
    meta,
    state,
    status: [state ? STATE_LABELS[state] : meta.archived ? 'Archiviert' : '', formatRelative(meta.updatedAt)].filter(Boolean).join(' · '),
    error: state === 'error' ? runtime.error : undefined,
    background,
    facts,
  }
})

// It would stay where the row was, or over what a click, a drag or a key brings.
useEventListener(window, ['scroll', 'wheel', 'pointerdown', 'dragstart', 'keydown'], hideChatPreview, { capture: true, passive: true })
useEventListener(window, 'blur', hideChatPreview)
onBeforeUnmount(hideChatPreview)
</script>

<template>
  <HoverCard :open="shown !== null">
    <HoverCardContent
      v-if="shown && chatPreview.el"
      :reference="chatPreview.el"
      side="right"
      align="start"
      :side-offset="16"
      :collision-padding="8"
      class="pointer-events-none flex w-80 flex-col gap-2 p-3"
    >
      <div class="flex flex-col gap-0.5">
        <span class="line-clamp-4 text-sm font-medium wrap-anywhere">{{ shown.meta.title }}</span>
        <span class="flex items-center gap-1.5 text-xs text-muted-foreground">
          <SessionMark v-if="shown.state" :state="shown.state" :provider="shown.meta.provider" />
          {{ shown.status }}
        </span>
      </div>
      <p v-if="shown.error" class="line-clamp-3 text-xs wrap-anywhere text-destructive">{{ shown.error }}</p>
      <p v-else-if="shown.meta.preview" class="line-clamp-3 text-xs wrap-anywhere text-muted-foreground">{{ shown.meta.preview }}</p>
      <p v-if="shown.background" class="text-xs text-muted-foreground">{{ shown.background }}</p>
      <ul class="flex flex-col gap-1 border-t pt-2 text-xs">
        <li v-for="fact in shown.facts" :key="fact.text" class="flex min-w-0 items-start gap-1.5">
          <component :is="fact.icon" class="mt-0.5 size-3 shrink-0 text-muted-foreground" />
          <span class="flex min-w-0 flex-col">
            <span class="wrap-anywhere">{{ fact.text }}</span>
            <span v-if="fact.detail" class="wrap-anywhere text-muted-foreground">{{ fact.detail }}</span>
          </span>
        </li>
      </ul>
    </HoverCardContent>
  </HoverCard>
</template>
