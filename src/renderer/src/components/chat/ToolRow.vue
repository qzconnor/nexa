<script setup lang="ts">
import { CheckIcon, ChevronRightIcon, CircleSlashIcon, XIcon } from '@lucide/vue'
import { useIntervalFn } from '@vueuse/core'
import { computed, ref, shallowRef, watch } from 'vue'
import type { ToolItem } from '@shared/chat'
import { Spinner } from '@/components/ui/spinner'
import { changeLines, changeStats } from '@/lib/diff'
import { formatDuration } from '@/lib/format'
import AppLogo from '@/components/common/AppLogo.vue'
import { numberedLines } from '@/lib/read-output'
import { shellCommand } from '@/lib/shells'
import { nexaToolView, TOOL_META } from '@/lib/tools'
import { cn } from '@/lib/utils'
import { useProjectPath } from '@/composables/useProjectPath'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import DiffView from './DiffView.vue'
import ToolMenu from './ToolMenu.vue'

/**
 * One tool call: icon in the colour of what it does, its title and main argument, its state. Opened,
 * it shows what it changed (diff), ran (command and output) or found. A right-click copies its command
 * and output and offers the files and folders it names (ToolMenu).
 */
const props = defineProps<{ tool: ToolItem }>()
const settings = useSettingsStore()
const sessions = useSessionsStore()
const ui = useUiStore()
const { shorten, relative } = useProjectPath()
/** Nexa's own tools are the app, not a server like any other: its mark, and what they do in words. */
const nexa = computed(() => nexaToolView(props.tool, (id) => sessions.get(id)?.title))
const title = computed(() => nexa.value?.title ?? props.tool.title)
const detail = computed(() => {
  // While it runs, how far it is says more than its argument.
  if (props.tool.progress && props.tool.status === 'running') return props.tool.progress
  const text = nexa.value ? nexa.value.detail : props.tool.detail
  return text ? shorten(text) : ''
})

const meta = computed(() => TOOL_META[props.tool.tool])
const running = computed(() => props.tool.status === 'running' || props.tool.status === 'pending')
const failed = computed(() => props.tool.status === 'error')
const hasChanges = computed(() => !!props.tool.changes?.length)
const output = computed(() => (props.tool.output ?? '').replace(/\s+$/, ''))
const inputText = computed(() => {
  if (props.tool.text) return props.tool.text
  const input = props.tool.input
  // An empty `{}` says nothing.
  if (input === undefined || input === null || (typeof input === 'object' && !Object.keys(input).length)) return ''
  if (props.tool.tool === 'bash') {
    // All lines of the command: the row has them on one, cut.
    const command = (input as { command?: unknown }).command
    return typeof command === 'string' && command.trim() ? shorten(shellCommand(props.tool)) : detail.value
  }
  try {
    return JSON.stringify(input, null, 2)
  } catch {
    return String(input)
  }
})
const expandable = computed(
  () => !(nexa.value?.plumbing && !failed.value) && (hasChanges.value || !!output.value || (!!inputText.value && props.tool.tool !== 'read')),
)
/** A shell that runs on in the background: its state, and the way to its output. */
const background = computed(() => (props.tool.shell?.background ? props.tool.shell.status : null))
const BACKGROUND_STATE = { running: 'läuft', done: 'beendet', error: 'fehlgeschlagen', stopped: 'abgebrochen' } as const
const duration = computed(() => (props.tool.endedAt ? props.tool.endedAt - props.tool.startedAt : null))
/** How it went, in words, for its menu (ToolMenu). */
const statusLabel = computed(() => {
  if (running.value) return 'läuft'
  if (props.tool.status === 'denied') return 'abgelehnt'
  if (failed.value) return props.tool.exitCode ? `fehlgeschlagen (exit ${props.tool.exitCode})` : 'fehlgeschlagen'
  return 'fertig'
})

/** A step that takes longer says how long, while it runs and after; a short one only on hover. */
const LONG_STEP_MS = 10_000
const now = shallowRef(Date.now())
// Ticks only while the call runs: a chat has hundreds of rows.
const clock = useIntervalFn(() => (now.value = Date.now()), 1000, { immediate: false })
watch(
  running,
  (on) => {
    now.value = Date.now()
    if (on) clock.resume()
    else clock.pause()
  },
  { immediate: true },
)
const took = computed(() => (running.value ? Math.max(0, now.value - props.tool.startedAt) : duration.value))
const longStep = computed(() => took.value !== null && took.value >= LONG_STEP_MS)

// Edits open by themselves, as in the CLIs (unless diffs stay folded), failures always.
const open = ref((hasChanges.value && !settings.settings.chat.collapseDiffs) || failed.value)
watch(failed, (now) => now && (open.value = true))
watch(hasChanges, (now) => now && !settings.settings.chat.collapseDiffs && (open.value = true))
/**
 * One file changed: the row names it (its name, then its folder) and counts its lines, so its diff below
 * goes without a head that would say all that again.
 */
const single = computed(() => (props.tool.changes?.length === 1 && !nexa.value ? props.tool.changes[0] : null))
const singleFile = computed(() => {
  const change = single.value
  if (!change) return null
  const shown = relative(change.path)
  const cut = Math.max(shown.lastIndexOf('/'), shown.lastIndexOf('\\'))
  const stats = changeStats(changeLines(change))
  return {
    name: shown.slice(cut + 1),
    dir: cut > 0 ? shown.slice(0, cut).replace(/\\/g, '/') : '',
    added: stats.added,
    removed: stats.removed,
    label: change.type === 'add' ? 'neu' : change.type === 'delete' ? 'gelöscht' : '',
  }
})

/** "File created successfully at …" under a diff only repeats it; what went wrong stays. */
const shownOutput = computed(() => (hasChanges.value && !failed.value ? '' : output.value))

/** A file that was read: its line numbers in a column of their own, not in the text. */
const MAX_READ_LINES = 2000
const numbered = computed(() => {
  if (props.tool.tool !== 'read' || failed.value || !shownOutput.value) return null
  const read = numberedLines(shownOutput.value)
  if (!read) return null
  const lines = read.lines.slice(0, MAX_READ_LINES)
  return { lines, more: read.lines.length - lines.length, note: read.note, digits: String(lines.at(-1)!.n).length }
})
</script>

<template>
  <ToolMenu :tool="tool">
    <div class="group/tool">
      <div :class="cn('flex w-full min-w-0 items-center rounded-md text-[0.85rem] transition-colors', expandable && 'hover:bg-muted/60')">
        <button
          type="button"
          :disabled="!expandable"
          class="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-md py-1.5 pr-2 pl-2 text-left"
          :aria-expanded="expandable ? open : undefined"
          @click="open = !open"
        >
          <AppLogo v-if="nexa" class="size-3.5 shrink-0" />
          <component :is="meta.icon" v-else :class="cn('size-3.5 shrink-0', meta.color)" />
          <span :class="cn('shrink-0 font-medium', running && 'text-shimmer')">{{ title }}</span>
          <template v-if="singleFile">
            <span class="max-w-[60%] shrink-0 truncate font-mono text-[0.78rem]" :title="single!.path">{{ singleFile.name }}</span>
            <span v-if="singleFile.label" class="shrink-0 rounded bg-muted px-1.5 text-[0.7rem] text-muted-foreground">{{ singleFile.label }}</span>
            <span v-if="singleFile.dir" class="min-w-0 truncate font-mono text-[0.72rem] text-muted-foreground" :title="single!.path">{{ singleFile.dir }}</span>
          </template>
          <span
            v-else-if="detail"
            :class="cn('min-w-0 truncate text-muted-foreground', nexa?.plumbing ? 'text-[0.8rem]' : 'font-mono text-[0.78rem]')"
            :title="nexa?.plumbing ? detail : tool.detail"
            >{{ detail }}</span
          >
          <span v-if="tool.server && tool.tool === 'mcp' && !nexa" class="shrink-0 rounded bg-muted px-1.5 text-[0.7rem] text-muted-foreground">{{ tool.server }}</span>
        </button>
        <!--
          Beside the row's button, not in it: the chip of a shell in the background is a button of its own,
          and a button in a button is none for the keyboard and screen readers. A click here opens the row
          as well; the keyboard has its button for that.
        -->
        <span class="flex shrink-0 items-center gap-1.5 self-stretch pr-2 pl-2 text-xs text-muted-foreground" @click="expandable && (open = !open)">
          <button
            v-if="background"
            type="button"
            :class="
              cn(
                'flex items-center gap-1.5 rounded-full border px-2 py-px text-[0.7rem] outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50',
                ui.shellId === tool.id && 'bg-muted text-foreground',
              )
            "
            :aria-pressed="ui.shellId === tool.id"
            v-tooltip="'Shell im Hintergrund: Ausgabe zeigen'"
            @click.stop="ui.shellId = ui.shellId === tool.id ? null : tool.id"
          >
            <span
              :class="
                cn(
                  'size-1.5 rounded-full',
                  background === 'running' ? 'animate-pulse bg-(--tool-run)' : background === 'error' ? 'bg-destructive' : 'bg-muted-foreground/60',
                )
              "
            />
            Hintergrund · {{ BACKGROUND_STATE[background] }}
          </button>
          <span
            v-if="longStep || (!running && took !== null && took > 1500)"
            :class="cn('tabular-nums', !longStep && 'opacity-0 transition-opacity group-hover/tool:opacity-100')"
            >{{ formatDuration(took!) }}</span
          >
          <span v-if="tool.exitCode !== undefined && tool.exitCode !== null && tool.exitCode !== 0" class="font-mono text-destructive">exit {{ tool.exitCode }}</span>
          <!-- Next to the state, so the counts line up whether a duration hides before them or not. -->
          <span v-if="singleFile" class="font-mono tabular-nums">
            <span class="text-(--syn-green)">+{{ singleFile.added }}</span>
            <span class="ml-1 text-(--syn-red)">−{{ singleFile.removed }}</span>
          </span>
          <Spinner v-if="running" class="size-3.5" />
          <XIcon v-else-if="failed" class="size-3.5 text-destructive" />
          <CircleSlashIcon v-else-if="tool.status === 'denied'" class="size-3.5" />
          <CheckIcon v-else class="size-3.5 text-(--tool-run) opacity-70" />
          <ChevronRightIcon v-if="expandable" :class="cn('size-3.5 transition-transform', open && 'rotate-90')" />
        </span>
      </div>
      <div v-if="open && expandable" class="mt-1 mb-2 ml-7 flex flex-col gap-2">
        <template v-if="hasChanges">
          <DiffView v-for="change in tool.changes" :key="change.path" :change="change" :bare="!!single" />
        </template>
        <pre
          v-else-if="inputText && tool.tool !== 'read'"
          class="selectable max-h-48 overflow-auto rounded-md border bg-(--code-bg) px-3 py-2 font-mono text-[0.78rem] whitespace-pre-wrap text-(--code-fg)"
        ><span v-if="tool.tool === 'bash'" class="text-(--syn-comment) select-none">$ </span>{{ inputText }}</pre>
        <div v-if="numbered" class="selectable max-h-72 overflow-auto rounded-md border bg-(--code-bg) py-2 font-mono text-[0.78rem] text-(--code-fg)">
          <!-- A row per line, so a copy has its line breaks; the numbers stay out of it. -->
          <div v-for="line in numbered.lines" :key="line.n" class="flex gap-3 px-3">
            <span class="shrink-0 text-right text-(--syn-comment) tabular-nums select-none" :style="{ width: `${numbered.digits}ch` }">{{ line.n }}</span>
            <span class="min-w-0 flex-1 break-words whitespace-pre-wrap">{{ line.text }}</span>
          </div>
          <p v-if="numbered.more" class="px-3 pt-1 text-(--syn-comment) select-none">… {{ numbered.more }} weitere Zeilen</p>
          <p v-if="numbered.note" class="mx-3 mt-2 border-t pt-2 font-sans text-[0.75rem] whitespace-pre-wrap text-muted-foreground">{{ numbered.note }}</p>
        </div>
        <pre
          v-else-if="shownOutput"
          :class="
            cn(
              'selectable max-h-72 overflow-auto rounded-md border bg-(--code-bg) px-3 py-2 font-mono text-[0.78rem] whitespace-pre-wrap text-(--code-fg)',
              failed && 'border-destructive/40',
            )
          "
          >{{ shownOutput.length > 20000 ? shownOutput.slice(0, 20000) + '\n…' : shownOutput }}</pre
        >
      </div>
    </div>
    <template #subject>
      <AppLogo v-if="nexa" class="size-3.5 shrink-0" />
      <component :is="meta.icon" v-else :class="cn('size-3.5 shrink-0', meta.color)" />
      <span class="truncate">{{ title }}</span>
      <span class="-ml-1 shrink-0">· {{ statusLabel }}</span>
    </template>
  </ToolMenu>
</template>
