<script setup lang="ts">
import { CopyIcon, ScrollTextIcon, SquareDashedTextIcon, TerminalIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import type { ToolItem } from '@shared/chat'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { readRightClick, stringsIn } from '@/lib/chat-menu'
import { attempt } from '@/lib/errors'
import { formatDuration } from '@/lib/format'
import { shellCommand } from '@/lib/shells'
import type { PathSource } from '@/lib/text-paths'
import ChatMenuHeader from './ChatMenuHeader.vue'
import PathMenuItems from './PathMenuItems.vue'

/**
 * Right-click on a step of the agent (ToolRow): on top when it ran and how long, what it is (the slot
 * `subject`), below copying its command or input and its output, last the files and folders it names
 * (PathMenuItems): in its command and arguments, the files it changed, the absolute paths in its output.
 */
const props = defineProps<{ tool: ToolItem }>()
defineSlots<{ default(): unknown; subject(): unknown }>()

const selection = ref('')
const isCommand = computed(() => props.tool.tool === 'bash' && typeof (props.tool.input as { command?: unknown } | undefined)?.command === 'string')
/** The command as it ran, all its lines, or the input as JSON: what the step got. */
const input = computed(() => {
  if (isCommand.value) return shellCommand(props.tool)
  const value = props.tool.input
  if (value === undefined || value === null || (typeof value === 'object' && !Object.keys(value).length)) return ''
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
})
const output = computed(() => (props.tool.output ?? '').replace(/\s+$/, ''))
const ran = computed(() => (props.tool.endedAt ? formatDuration(props.tool.endedAt - props.tool.startedAt) : undefined))

const pathSources = computed<(string | PathSource)[]>(() => [
  ...(props.tool.changes ?? []).map((change) => change.path),
  ...(isCommand.value ? [shellCommand(props.tool)] : stringsIn(props.tool.input)),
  props.tool.detail ?? '',
  { text: output.value, absoluteOnly: true },
])

function capture(event: MouseEvent): void {
  selection.value = readRightClick(event).selection
}

const copy = (text: string) => void attempt(() => navigator.clipboard.writeText(text), 'Konnte nicht kopiert werden')
const keepFocus = (event: Event) => event.preventDefault()
</script>

<template>
  <ContextMenu>
    <ContextMenuTrigger as-child @contextmenu="capture">
      <slot />
    </ContextMenuTrigger>
    <ContextMenuContent class="w-max max-w-[min(28rem,90vw)] min-w-60" @close-auto-focus="keepFocus">
      <ChatMenuHeader :ts="tool.startedAt" :after="ran">
        <slot name="subject" />
      </ChatMenuHeader>
      <ContextMenuSeparator />
      <ContextMenuItem v-if="selection" @select="copy(selection)"><SquareDashedTextIcon /> Auswahl kopieren</ContextMenuItem>
      <ContextMenuItem v-if="input" @select="copy(input)">
        <component :is="isCommand ? TerminalIcon : CopyIcon" /> {{ isCommand ? 'Befehl kopieren' : 'Eingabe kopieren' }}
      </ContextMenuItem>
      <ContextMenuItem v-if="output" @select="copy(output)"><ScrollTextIcon /> Ausgabe kopieren</ContextMenuItem>
      <ContextMenuItem v-if="!input && !output && !selection" disabled>Nichts zu kopieren</ContextMenuItem>
      <PathMenuItems :sources="pathSources" />
    </ContextMenuContent>
  </ContextMenu>
</template>
