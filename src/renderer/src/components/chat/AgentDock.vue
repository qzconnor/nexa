<script setup lang="ts">
import { ArrowLeftIcon, BotIcon, CheckIcon, ChevronDownIcon, CircleStopIcon, XIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import type { AgentItem } from '@shared/chat'
import { Spinner } from '@/components/ui/spinner'
import { useClock } from '@/composables/useClock'
import { formatDuration } from '@/lib/format'
import { waitingAgents } from '@/lib/tools'
import { cn } from '@/lib/utils'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'

/**
 * The subagents at work, floating frosted over the chat above the composer (in a `.frost-backing`
 * wrapper): what each one does right now, or that it waits for an answer. It switches the chat
 * between the main thread and an agent's work, as the CLI's agent list does: a row shows the
 * agent's, „Hauptchat“ the main one.
 */
const props = defineProps<{ agents: AgentItem[] }>()
const ui = useUiStore()
const sessions = useSessionsStore()
const now = useClock(1000)

/** The agents a question waits in. The dock floats over the open chat, whose items are looked through only while it waits. */
const waiting = computed(() => {
  const id = sessions.activeId
  return id && sessions.runtime(id).status === 'waiting' ? waitingAgents(sessions.activeChat?.items ?? []) : new Set<string>()
})
const folded = ref(false)

/** More rows would cover too much of the chat; the rest on request. */
const MAX_ROWS = 4
const showAll = ref(false)

const running = computed(() => props.agents.filter((a) => a.status === 'running'))
const finished = computed(() => props.agents.length - running.value.length)
/** In the order they started; with too many, the running ones first (and the one shown), as they matter now. */
const rows = computed(() => {
  if (showAll.value || props.agents.length <= MAX_ROWS) return props.agents
  const first = (a: AgentItem) => a.status === 'running' || a.id === ui.agentId
  return [...props.agents.filter(first), ...props.agents.filter((a) => !first(a))].slice(0, MAX_ROWS)
})
const more = computed(() => props.agents.length - rows.value.length)

/** Folded, the one that waits for the user speaks for all, else the first at work. */
const lead = computed(() => running.value.find((a) => waiting.value.has(a.id)) ?? running.value[0])

const elapsed = (a: AgentItem) => formatDuration(Math.max(0, (a.endedAt ?? now.value) - a.startedAt))
function state(a: AgentItem): string {
  if (a.status === 'running') return waiting.value.has(a.id) ? 'wartet auf deine Antwort' : a.activity || 'startet …'
  return a.status === 'done' ? 'fertig' : a.status === 'error' ? 'fehlgeschlagen' : 'gestoppt'
}

/** Its work in place of the chat; again: back to the main chat. */
function open(agent: AgentItem): void {
  ui.agentId = ui.agentId === agent.id ? null : agent.id
}
</script>

<template>
  <div class="flex flex-col rounded-xl border bg-card/50 p-1.5 shadow-sm backdrop-blur-lg">
    <div class="flex h-7 items-center gap-2 pr-0.5 pl-2 text-3sm">
      <BotIcon class="size-3.5 shrink-0 text-primary" />
      <span class="font-medium">Agents</span>
      <span class="truncate text-muted-foreground tabular-nums">
        {{ running.length }} aktiv<template v-if="finished"> · {{ finished }} fertig</template>
      </span>
      <!-- Folded, the one at work still says what it does. -->
      <span v-if="folded && lead" class="min-w-0 flex-1 truncate text-3sm text-muted-foreground">
        <span :class="waiting.has(lead.id) ? 'text-warning' : 'text-shimmer'">{{ lead.description || lead.agentType }}: {{ state(lead) }}</span>
      </span>
      <div class="ml-auto flex shrink-0 items-center gap-0.5">
        <button
          v-if="ui.agentId"
          type="button"
          class="flex h-6 items-center gap-1 rounded-md px-1.5 text-3sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          v-tooltip="'Zurück zum Hauptchat (Esc)'"
          @click="ui.agentId = null"
        >
          <ArrowLeftIcon class="size-3.5" />
          Hauptchat
        </button>
        <button
          type="button"
          class="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          :aria-label="folded ? 'Agents ausklappen' : 'Agents einklappen'" v-tooltip="folded ? 'Agents ausklappen' : 'Agents einklappen'"
          :aria-expanded="!folded"
          @click="folded = !folded"
        >
          <ChevronDownIcon :class="cn('size-3.5 transition-transform', folded && 'rotate-180')" />
        </button>
      </div>
    </div>
    <div v-if="!folded" class="flex flex-col">
      <button
        v-for="a in rows"
        :key="a.id"
        type="button"
        :class="
          cn(
            'flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left transition-colors hover:bg-muted/60',
            ui.agentId === a.id && 'bg-primary/10 ring-1 ring-primary/25 ring-inset hover:bg-primary/15',
          )
        "
        :aria-label="`${a.description || a.agentType}: ${state(a)}`"
        :aria-current="ui.agentId === a.id ? 'page' : undefined"
        @click="open(a)"
      >
        <span class="flex size-4 shrink-0 items-center justify-center">
          <!-- The mark a waiting chat has in the sidebar. -->
          <span v-if="a.status === 'running' && waiting.has(a.id)" class="pulse-ring size-2 rounded-full bg-warning" />
          <Spinner v-else-if="a.status === 'running'" class="size-3.5 text-primary" />
          <CheckIcon v-else-if="a.status === 'done'" class="size-3.5 text-success" />
          <XIcon v-else-if="a.status === 'error'" class="size-3.5 text-destructive" />
          <CircleStopIcon v-else class="size-3.5 text-muted-foreground" />
        </span>
        <span :class="cn('max-w-[40%] shrink-0 truncate text-3sm font-medium', a.status !== 'running' && 'text-muted-foreground')">
          {{ a.description || a.agentType }}
        </span>
        <span v-if="a.description" class="shrink-0 rounded bg-muted px-1.5 text-2xs text-muted-foreground">{{ a.agentType }}</span>
        <span
          :class="
            cn(
              'min-w-0 flex-1 truncate text-3sm text-muted-foreground',
              waiting.has(a.id) ? 'text-warning' : a.status === 'running' && a.activity && 'text-shimmer',
              a.status === 'error' && 'text-destructive',
            )
          "
        >
          {{ state(a) }}
        </span>
        <span class="shrink-0 text-2xs text-muted-foreground tabular-nums">
          <template v-if="a.toolCount">{{ a.toolCount }} {{ a.toolCount === 1 ? 'Werkzeug' : 'Werkzeuge' }} · </template>{{ elapsed(a) }}
        </span>
      </button>
      <button
        v-if="more || (showAll && agents.length > MAX_ROWS)"
        type="button"
        class="flex h-7 items-center rounded-lg px-2 text-left text-3sm text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        @click="showAll = !showAll"
      >
        {{ showAll ? 'Weniger zeigen' : `+ ${more} weitere` }}
      </button>
    </div>
  </div>
</template>
