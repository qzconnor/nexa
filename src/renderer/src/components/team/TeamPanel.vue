<script setup lang="ts">
import { CircleStopIcon, PanelRightCloseIcon, UsersIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { useClock } from '@/composables/useClock'
import { attempt } from '@/lib/errors'
import { separatorValue } from '@/lib/separator-keys'
import { useShortcutKeys } from '@/lib/shortcut-keys'
import { heldReports, HELPER_GROUPS, helpersOf, helperState } from '@/lib/team'
import { cn } from '@/lib/utils'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { DEFAULT_TEAM_WIDTH, MIN_TEAM_WIDTH, useTeamPanelsStore } from '@/stores/team-panels'
import { useUiStore } from '@/stores/ui'
import TeamHelper from './TeamHelper.vue'
import TeamModeToggle from './TeamModeToggle.vue'

/**
 * The team of a chat, right of it: its helpers (shared/team.ts) by what they do, those that wait for the
 * user first, to answer right here. The chat itself is the coordinator. Its left edge drags it wider.
 */
const props = defineProps<{ sessionId: string; width: number; max: number; readonly?: boolean }>()
const emit = defineEmits<{ resizeStart: [] }>()
const sessions = useSessionsStore()
const settings = useSettingsStore()
const panels = useTeamPanelsStore()
const ui = useUiStore()
const now = useClock(5000)
const { withKeys } = useShortcutKeys()

const helpers = computed(() => helpersOf(sessions.metas, props.sessionId))
const groups = computed(() =>
  HELPER_GROUPS.map((group) => ({ ...group, helpers: helpers.value.filter((m) => helperState(m, sessions.runtime(m.id)) === group.id) })).filter((g) => g.helpers.length),
)
const atWork = computed(() => groups.value.filter((g) => g.id === 'running' || g.id === 'waiting').flatMap((g) => g.helpers))
const held = computed(() => heldReports(helpers.value, sessions.runtime(props.sessionId), sessions.runtime, now.value))
const enabled = computed(() => settings.settings.tools.teams && settings.settings.tools.chatTools)

const team = computed({
  get: () => !!sessions.get(props.sessionId)?.team,
  set: (value: boolean) => void attempt(() => sessions.update(props.sessionId, { team: value }), 'Ändern fehlgeschlagen'),
})

async function stopAll(): Promise<void> {
  await attempt(() => Promise.all(atWork.value.map((m) => sessions.interrupt(m.id))), 'Anhalten fehlgeschlagen')
}

/** Any prompt of the user's lets the reports through; this one is for who has nothing to add. */
const passOn = () => void attempt(() => sessions.send(props.sessionId, { text: 'Mach mit den Meldungen der Helfer weiter.' }), 'Senden fehlgeschlagen')

// ── Width ──

const panel = ref<HTMLElement | null>(null)
const resizing = ref(false)
let endResize: (() => void) | null = null
const maxWidth = () => Math.max(MIN_TEAM_WIDTH, props.max)

function setWidth(width: number): void {
  emit('resizeStart')
  panels.setWidth(Math.min(width, maxWidth()))
  panels.saveWidth()
}

function onResizeKey(event: KeyboardEvent): void {
  const width = separatorValue(event, true, { value: props.width, min: MIN_TEAM_WIDTH, max: maxWidth(), step: 16, initial: DEFAULT_TEAM_WIDTH, reversed: true })
  if (width === null) return
  event.preventDefault()
  setWidth(width)
}

function onResizeStart(event: PointerEvent): void {
  if (event.button !== 0 || !panel.value) return
  event.preventDefault()
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  const right = panel.value.getBoundingClientRect().right
  const max = maxWidth()
  emit('resizeStart')
  resizing.value = true
  // The browser's pages would take the pointer as it passes over them (main.css).
  document.documentElement.dataset.resizing = 'col'
  const move = (e: PointerEvent) => panels.setWidth(Math.min(right - e.clientX, max))
  const end = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', end)
    handle.removeEventListener('pointercancel', end)
    resizing.value = false
    delete document.documentElement.dataset.resizing
    panels.saveWidth()
    endResize = null
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', end)
  handle.addEventListener('pointercancel', end)
  endResize = end
}
onBeforeUnmount(() => endResize?.())
</script>

<template>
  <aside ref="panel" aria-label="Team" class="relative flex h-full shrink-0 flex-col border-l" :style="{ width: `${width}px` }">
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Breite des Teams ändern"
      tabindex="0"
      :aria-valuenow="Math.round(width)"
      :aria-valuemin="MIN_TEAM_WIDTH"
      class="group/handle absolute inset-y-0 -left-[5px] z-20 w-[9px] cursor-col-resize outline-none"
      @pointerdown="onResizeStart"
      @dblclick="setWidth(DEFAULT_TEAM_WIDTH)"
      @keydown="onResizeKey"
    >
      <div
        :class="
          cn('absolute inset-y-0 left-[4px] w-px transition-colors group-hover/handle:bg-primary/60 group-focus-visible/handle:bg-primary', resizing && 'bg-primary/60')
        "
      />
    </div>

    <div class="flex h-11 shrink-0 items-center gap-2 border-b pr-1.5 pl-3">
      <TeamModeToggle v-if="enabled" v-model="team" :disabled="readonly" />
      <h2 v-else class="text-sm font-medium">Team</h2>
      <div class="ml-auto flex items-center gap-1">
        <Button v-if="atWork.length && !readonly" variant="ghost" size="icon-sm" aria-label="Alle Helfer anhalten" v-tooltip.bottom="'Alle Helfer anhalten'" @click="stopAll">
          <CircleStopIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Team ausblenden" v-tooltip.bottom="withKeys('Team ausblenden', 'team')" @click="panels.setOpen(sessionId, false)">
          <PanelRightCloseIcon />
        </Button>
      </div>
    </div>

    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      <div v-if="held" class="flex flex-col gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-3sm leading-snug" role="status">
        <p>{{ held === 1 ? 'Eine Meldung wartet' : `${held} Meldungen warten` }}, bis du dem Chat schreibst.</p>
        <Button v-if="!readonly" variant="outline" size="xs" class="self-start" @click="passOn">Weitermachen</Button>
      </div>

      <section v-for="group in groups" :key="group.id" :aria-label="group.title" class="flex flex-col gap-1.5">
        <h3 class="flex items-center px-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
          {{ group.title }}
          <span class="ml-auto font-normal tabular-nums">{{ group.helpers.length }}</span>
        </h3>
        <ul class="flex flex-col divide-y overflow-hidden rounded-xl border bg-card/40">
          <TeamHelper v-for="helper in group.helpers" :key="helper.id" :meta="helper" />
        </ul>
      </section>

      <div v-if="!helpers.length" class="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
        <UsersIcon class="size-8 text-muted-foreground" />
        <p class="text-sm font-medium">Noch keine Helfer</p>
        <p class="text-3sm text-balance text-muted-foreground">
          <template v-if="!enabled">Der Agent dieses Chats kann Teile seiner Aufgabe an andere Chats geben, wenn du es erlaubst.</template>
          <template v-else-if="team">Schreib deine Aufgabe. Der Agent schlägt dir Helfer vor, und du entscheidest, welche starten.</template>
          <template v-else>Mit „Team“ schlägt dir der Agent Helfer für Teile der Aufgabe vor. Bei „Allein“ startet er nur welche, wenn du ihn darum bittest.</template>
        </p>
        <Button v-if="!enabled && !readonly" variant="outline" size="sm" @click="ui.openSettings('tools', 'tools.teams')">Einstellungen öffnen</Button>
      </div>
    </div>
  </aside>
</template>
