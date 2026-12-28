<script setup lang="ts">
import { CircleStopIcon, FolderGit2Icon, SquareArrowOutUpRightIcon } from '@lucide/vue'
import { computed } from 'vue'
import InteractionCard from '@/components/chat/InteractionCard.vue'
import ProviderIcon from '@/components/common/ProviderIcon.vue'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useChatActions } from '@/composables/useChatActions'
import { useClock } from '@/composables/useClock'
import { provideProjectPath } from '@/composables/useProjectPath'
import { attempt } from '@/lib/errors'
import { formatAge, formatDuration } from '@/lib/format'
import { helperNote, helperState } from '@/lib/team'
import { cn } from '@/lib/utils'
import { useChatWindowsStore } from '@/stores/chat-windows'
import { useDevice } from '@/stores/device'
import { useInboxStore } from '@/stores/inbox'
import { useSessionsStore } from '@/stores/sessions'
import type { SessionMeta } from '@shared/types'

/** A helper in the team panel: what it does and said last, a click opens its chat. What it asks is answered right here. */
const props = defineProps<{ meta: SessionMeta }>()
const sessions = useSessionsStore()
const chat = useChatActions()
const windows = useChatWindowsStore()
const device = useDevice()
const now = useClock(1000)

const runtime = computed(() => sessions.runtime(props.meta.id))
const state = computed(() => helperState(props.meta, runtime.value))
const note = computed(() => helperNote(props.meta, runtime.value))
const since = computed(() => {
  const started = runtime.value.turnStartedAt
  return state.value === 'running' && started ? formatDuration(Math.max(0, now.value - started)) : formatAge(props.meta.updatedAt, now.value)
})
// The inbox has a waiting chat's questions without its chat being loaded; asked only while one waits.
const pending = computed(() =>
  state.value === 'waiting' ? (useInboxStore().rows.find((r) => r.device === device && r.entry.id === props.meta.id)?.entry.pending ?? []) : [],
)
provideProjectPath(computed(() => sessions.cwdOf(props.meta)))

const stop = () => void attempt(() => sessions.interrupt(props.meta.id), 'Anhalten fehlgeschlagen')
</script>

<template>
  <li class="flex flex-col">
    <div class="group relative">
      <button
        type="button"
        class="flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors outline-none hover:bg-accent/50 focus-visible:bg-accent/50"
        @click="chat.open(meta.id)"
      >
        <ProviderIcon :provider="meta.provider" class="mt-0.5 size-4 shrink-0" />
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex items-center gap-2">
            <span class="min-w-0 flex-1 truncate text-2sm font-medium">{{ meta.title }}</span>
            <Spinner v-if="state === 'running'" class="size-3 text-primary" />
            <span class="shrink-0 text-2xs text-muted-foreground tabular-nums">{{ since }}</span>
          </span>
          <span v-if="note" :class="cn('text-xs', state === 'trouble' ? 'text-destructive' : 'text-muted-foreground')">{{ note }}</span>
          <span v-if="runtime.error" class="line-clamp-2 text-xs break-words text-muted-foreground">{{ runtime.error }}</span>
          <span v-else-if="meta.preview" class="line-clamp-2 text-xs break-words text-muted-foreground">{{ meta.preview }}</span>
          <span v-if="meta.worktree" class="mt-0.5 flex min-w-0 items-center gap-1 text-2xs text-muted-foreground" v-tooltip="meta.worktree.path">
            <FolderGit2Icon class="size-3 shrink-0" />
            <span class="truncate">{{ meta.worktree.branch }}</span>
          </span>
        </span>
      </button>
      <div class="absolute top-1.5 right-1.5 flex rounded-md border bg-card opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <Button v-if="state === 'running' || state === 'waiting'" variant="ghost" size="icon-xs" :aria-label="`${meta.title} anhalten`" v-tooltip="'Anhalten'" @click="stop">
          <CircleStopIcon />
        </Button>
        <Button v-if="!device" variant="ghost" size="icon-xs" :aria-label="`${meta.title} in eigenem Fenster öffnen`" v-tooltip="'In eigenem Fenster öffnen'" @click="windows.popOut(meta.id)">
          <SquareArrowOutUpRightIcon />
        </Button>
      </div>
    </div>
    <div v-for="item in pending" :key="item.id" class="px-3 pb-3">
      <InteractionCard :item="item" :session-id="meta.id" />
    </div>
  </li>
</template>
