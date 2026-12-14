<script setup lang="ts">
import {
  BoldIcon,
  BookPlusIcon,
  ClipboardPasteIcon,
  CodeIcon,
  CopyIcon,
  EyeOffIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  Redo2Icon,
  ScissorsIcon,
  SquareCodeIcon,
  StrikethroughIcon,
  TextQuoteIcon,
  TextSelectIcon,
  Undo2Icon,
} from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import { computed, onBeforeUnmount, reactive, ref, shallowRef, type Component } from 'vue'
import type { EditAction, EditMenuRequest } from '@shared/edit-menu'
import type { SpellSuggestion, SpellWordList } from '@shared/spellcheck'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { editShortcuts, suggestionTags, textAround, wordAround } from '@/lib/edit-menu'
import { attempt } from '@/lib/errors'
import { applyTextEdit, formatMarkdown, isMarkdownField, type MarkdownFormat } from '@/lib/markdown-format'

/**
 * The menu of a right click into a text field or onto selected text, in the app's look (see
 * shared/edit-menu.ts): suggestions for a misspelled word with adding it to the dictionary or ignoring
 * it, what a text field does, and Markdown as icons in fields that take it (`data-markdown`). It opens
 * where the click was, once the main process passed on what Chromium found there.
 */

type TextField = HTMLTextAreaElement | HTMLInputElement

/** Where the focus and the selection were: the menu takes the focus, its entries act there again. */
interface Spot {
  field: TextField | null
  restore(): void
}

/** Inputs with a selection to set (`number` and `email` have none). */
const TEXT_INPUTS = new Set(['text', 'search', 'url', 'tel', 'password'])
/** A short wait for the suggestions, so that the menu doesn't open first and grow after. */
const SUGGESTIONS_WAIT_MS = 150

const FORMATS: { format: MarkdownFormat; label: string; icon: Component }[] = [
  { format: 'bold', label: 'Fett', icon: BoldIcon },
  { format: 'italic', label: 'Kursiv', icon: ItalicIcon },
  { format: 'strike', label: 'Durchgestrichen', icon: StrikethroughIcon },
  { format: 'code', label: 'Code', icon: CodeIcon },
  { format: 'codeBlock', label: 'Codeblock', icon: SquareCodeIcon },
  { format: 'link', label: 'Link', icon: LinkIcon },
  { format: 'quote', label: 'Zitat', icon: TextQuoteIcon },
  { format: 'list', label: 'Liste', icon: ListIcon },
  { format: 'orderedList', label: 'Nummerierte Liste', icon: ListOrderedIcon },
]

const KEYS = editShortcuts(window.api.platform === 'darwin')

const open = ref(false)
/** A new menu for every right click: one still open moves along with nothing of the last one left. */
const round = ref(0)
const point = reactive({ x: 0, y: 0 })
const request = shallowRef<EditMenuRequest | null>(null)
/** null while they are being looked for. */
const suggestions = shallowRef<SpellSuggestion[] | null>(null)
const markdown = ref(false)

let spot: Spot = { field: null, restore() {} }
/** Something in the menu was chosen, or the user clicked elsewhere: the focus is not to go back. */
let settled = false

const word = computed(() => request.value?.misspelledWord ?? '')
const flags = computed(() => request.value?.editFlags)
const tags = computed(() => suggestionTags(suggestions.value ?? []))

// The click is seen here first; what Chromium found there comes after, from the main process.
const click = { x: 0, y: 0 }
useEventListener(window, 'contextmenu', (event: MouseEvent) => {
  click.x = event.clientX
  click.y = event.clientY
}, { capture: true })
// A menu of the system closes with the window losing the focus; this one too.
useEventListener(window, 'blur', () => (open.value = false))

const stop = window.api.editMenu.onOpen((next) => void show(next))
onBeforeUnmount(stop)

function textField(el: Element | null): TextField | null {
  if (el instanceof HTMLTextAreaElement) return el
  if (el instanceof HTMLInputElement && TEXT_INPUTS.has(el.type)) return el
  return null
}

function capture(): Spot {
  const active = document.activeElement
  const field = textField(active)
  if (field) {
    const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = field
    return {
      field,
      restore() {
        field.focus({ preventScroll: true })
        if (start !== null && end !== null) field.setSelectionRange(start, end, direction ?? undefined)
      },
    }
  }
  // Text selected on the page (a message, a file): the copy takes it from the selection.
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
  const focused = active instanceof HTMLElement && active !== document.body ? active : null
  return {
    field: null,
    restore() {
      focused?.focus({ preventScroll: true })
      if (range && selection) {
        selection.removeAllRanges()
        selection.addRange(range)
      }
    },
  }
}

async function show(next: EditMenuRequest): Promise<void> {
  const id = ++round.value
  open.value = false
  settled = false
  spot = capture()
  point.x = click.x
  point.y = click.y
  request.value = next
  markdown.value = next.isEditable && isMarkdownField(spot.field)
  suggestions.value = null
  if (next.misspelledWord) {
    const field = spot.field
    const context = field ? textAround(field.value, field.selectionStart ?? 0, field.selectionEnd ?? 0) : ''
    const loading = window.api.spellcheck.suggest(next.misspelledWord, context).catch(() => [])
    void loading.then((list) => {
      if (round.value === id) suggestions.value = list
    })
    await Promise.race([loading, new Promise((done) => setTimeout(done, SUGGESTIONS_WAIT_MS))])
    if (round.value !== id) return
  }
  open.value = true
}

/** The misspelled word in the field, selected; null where it can't be found any more. */
function selectWord(): TextField | null {
  spot.restore()
  const field = spot.field
  if (!field || !word.value) return null
  const start = field.selectionStart ?? 0
  const end = field.selectionEnd ?? 0
  const range = field.value.slice(start, end) === word.value ? ([start, end] as const) : wordAround(field.value, start, word.value)
  if (!range) return null
  field.setSelectionRange(range[0], range[1])
  return field
}

function replace(text: string): void {
  settled = true
  const field = selectWord()
  if (field) {
    const at = field.selectionStart! + text.length
    applyTextEdit(field, { start: field.selectionStart!, end: field.selectionEnd!, text, selection: [at, at] })
  }
}

function learn(list: SpellWordList): void {
  const known = word.value
  void attempt(() => window.api.spellcheck.addWord(known, list), 'Wort konnte nicht gespeichert werden')
  // Chromium checks a field again only once something is typed in it: the word written over
  // itself loses its mark at once, the same word elsewhere in the field on the next key.
  replace(known)
}

function format(kind: MarkdownFormat): void {
  settled = true
  spot.restore()
  const field = spot.field
  if (!field) return
  applyTextEdit(field, formatMarkdown(field.value, field.selectionStart ?? 0, field.selectionEnd ?? 0, kind))
}

function run(action: EditAction): void {
  settled = true
  spot.restore()
  void attempt(() => window.api.editMenu.run(action))
}

/** The menu doesn't hand the focus to its invisible anchor: back into the field, unless it went elsewhere. */
function onCloseAutoFocus(event: Event): void {
  event.preventDefault()
  if (!settled) spot.restore()
}
</script>

<template>
  <DropdownMenu :key="round" v-model:open="open" :modal="false">
    <DropdownMenuTrigger as-child>
      <span aria-hidden="true" class="pointer-events-none fixed size-0" :style="{ left: `${point.x}px`, top: `${point.y}px` }" />
    </DropdownMenuTrigger>
    <DropdownMenuContent
      side="right"
      align="start"
      :side-offset="2"
      class="w-max max-w-[min(22rem,90vw)] min-w-56"
      @close-auto-focus="onCloseAutoFocus"
      @pointer-down-outside="settled = true"
    >
      <template v-if="word">
        <DropdownMenuItem v-if="suggestions === null" disabled><Spinner /> Vorschläge werden gesucht …</DropdownMenuItem>
        <template v-else>
          <DropdownMenuItem v-for="(suggestion, index) in suggestions" :key="suggestion.word" class="font-medium" @select="replace(suggestion.word)">
            <span class="truncate">{{ suggestion.word }}</span>
            <span v-if="tags[index]" class="ml-auto pl-4 text-[0.65rem] font-normal tracking-wide text-muted-foreground">{{ tags[index] }}</span>
          </DropdownMenuItem>
          <DropdownMenuItem v-if="!suggestions.length" disabled>Keine Vorschläge</DropdownMenuItem>
        </template>
        <DropdownMenuSeparator />
        <DropdownMenuItem @select="learn('dictionary')"><BookPlusIcon /> Zum Wörterbuch hinzufügen</DropdownMenuItem>
        <DropdownMenuItem @select="learn('ignored')"><EyeOffIcon /> Ignorieren</DropdownMenuItem>
        <DropdownMenuSeparator />
      </template>
      <template v-if="request?.isEditable">
        <DropdownMenuItem :disabled="!flags?.canUndo" @select="run('undo')">
          <Undo2Icon /> Rückgängig <DropdownMenuShortcut>{{ KEYS.undo }}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem :disabled="!flags?.canRedo" @select="run('redo')">
          <Redo2Icon /> Wiederholen <DropdownMenuShortcut>{{ KEYS.redo }}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem :disabled="!flags?.canCut" @select="run('cut')">
          <ScissorsIcon /> Ausschneiden <DropdownMenuShortcut>{{ KEYS.cut }}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem :disabled="!flags?.canCopy" @select="run('copy')">
          <CopyIcon /> Kopieren <DropdownMenuShortcut>{{ KEYS.copy }}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem :disabled="!flags?.canPaste" @select="run('paste')">
          <ClipboardPasteIcon /> Einfügen <DropdownMenuShortcut>{{ KEYS.paste }}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem :disabled="!flags?.canSelectAll" @select="run('selectAll')">
          <TextSelectIcon /> Alles auswählen <DropdownMenuShortcut>{{ KEYS.selectAll }}</DropdownMenuShortcut>
        </DropdownMenuItem>
      </template>
      <DropdownMenuItem v-else @select="run('copy')">
        <CopyIcon /> Kopieren <DropdownMenuShortcut>{{ KEYS.copy }}</DropdownMenuShortcut>
      </DropdownMenuItem>
      <template v-if="markdown">
        <DropdownMenuSeparator />
        <div class="flex items-center justify-between gap-0.5" role="group" aria-label="Markdown">
          <DropdownMenuItem
            v-for="item in FORMATS"
            :key="item.format"
            v-tooltip.bottom="item.label"
            :aria-label="item.label"
            class="size-7 justify-center p-0 text-muted-foreground"
            @select="format(item.format)"
          >
            <component :is="item.icon" class="size-3.5" />
          </DropdownMenuItem>
        </div>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
