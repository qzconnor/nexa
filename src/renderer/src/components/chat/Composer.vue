<script setup lang="ts">
import { ArrowUpIcon, ChevronDownIcon, FolderIcon, MicIcon, PaperclipIcon, SettingsIcon, SquareIcon, TerminalIcon, XIcon } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { ContextUsage, PermissionMode, ProviderId } from '@shared/chat'
import { PERMISSION_MODES, PROVIDERS } from '@shared/providers'
import type { PromptTemplate } from '@shared/prompt-templates'
import type { CommandOption, ModelDefaults } from '@shared/types'
import { voiceAvailable } from '@shared/voice'
import ImageViewer from '@/components/common/ImageViewer.vue'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Spinner } from '@/components/ui/spinner'
import { findChatRefs } from '@shared/chat-refs'
import { useChatRefs } from '@/composables/useChatRefs'
import { useDropZone } from '@/composables/useDropZone'
import { useProjectPath } from '@/composables/useProjectPath'
import { usePromptTemplates } from '@/composables/usePromptTemplates'
import { useVoiceInput } from '@/composables/useVoiceInput'
import { appCommandOf, appCommandOptions, mergeCommands, type AppCommand } from '@/lib/chat-commands'
import { applySuggestion, filterChats, filterCommands, findPaths, triggerAt, typedOut, type Suggestion, type SuggestTrigger } from '@/lib/composer-suggest'
import { effortLabel, effortTone } from '@/lib/effort'
import { attempt } from '@/lib/errors'
import { isWindows } from '@/lib/platform'
import { FILE_TREE_DRAG_TYPE, mentionOf } from '@/lib/file-tree'
import { isOwnPrompt, promptsOf, stepHistory, withRecalled, type HistoryWalk } from '@/lib/prompt-history'
import { nextPlaceholder, placeholdersOf, templateOf, templateOptions, type FilledTemplate } from '@/lib/prompt-templates'
import { fileImageUrl } from '@/lib/tools'
import { cn } from '@/lib/utils'
import { tooltipAt } from '@/lib/tooltip'
import { spokenText, voiceAnchor, withSpoken, type VoiceAnchor } from '@/lib/voice-text'
import { useAccountsStore } from '@/stores/accounts'
import { returnedDraft, useComposerStore, type Draft } from '@/stores/composer'
import { useDevice } from '@/stores/device'
import { useDevicesStore } from '@/stores/devices'
import { useProvidersStore } from '@/stores/providers'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ComposerAddMenu from './ComposerAddMenu.vue'
import ComposerControls from './ComposerControls.vue'
import ComposerPullRequests from './ComposerPullRequests.vue'
import ContextCard from './ContextCard.vue'
import ComposerSettings from './ComposerSettings.vue'
import ComposerSuggest from './ComposerSuggest.vue'
import VoiceMeter from './VoiceMeter.vue'

/**
 * Where prompts are written: text, pasted or dropped images (a click shows one large), commands,
 * skills, files and other chats (`#`, marked in the field) completed as they are typed; below it the CLI and account, and by the send button
 * the gear with model, effort, Ultracode and permission mode. While the agent works a prompt is sent
 * as any other and waits in the chat until the agent takes it up (↑ takes the waiting ones back into
 * the field); with the field empty, the button stops the turn. `!` at the start turns it into the shell mode, as in Claude Code: the line runs
 * as a command in the chat's folder (on the start page in a new chat, as a first prompt would).
 * The microphone (Ctrl+M) writes what is said at the cursor while one speaks, for every CLI; it is
 * there while a Claude account is signed in (the recognition is Claude's).
 */
const props = defineProps<{
  provider: ProviderId
  /** The account of the chat for its CLI. */
  account?: string
  model: string
  effort: string
  mode: PermissionMode
  /** Claude's Ultracode for the chat; missing: as the CLI's settings say. */
  ultracode?: boolean
  busy?: boolean
  context?: ContextUsage
  /** The CLI compacts the chat's context right now (its ring turns meanwhile). */
  compacting?: boolean
  /** The open chat (none on the start page): its context in detail, its MCP servers. */
  sessionId?: string
  /** More folders the chat's agent works in (`SessionMeta.dirs`). */
  dirs?: string[]
  /** „Team“ or „Allein“ (`SessionMeta.team`); missing: not offered. */
  team?: boolean | null
  /** Kept per chat while it isn't sent. */
  draftKey?: string
  autofocus?: boolean
  disabled?: boolean
  /** Floats over the chat, frosted (in a `.frost-backing` wrapper). */
  floating?: boolean
  /** What the user will likely write next (`SessionRuntime.suggestion`): grey in the empty field, Tab or → takes it. */
  suggestion?: string
  /**
   * Sends a prompt (`@send`); a prop, not an event, so the field hears back: `false` when it didn't go,
   * and the prompt comes back into the field (or its chat's draft) instead of being lost.
   */
  onSend?: (input: Draft) => Promise<boolean | void> | boolean | void
  /** Stops the turn (`@stop`); `false` when that failed, and the button is there again at once. */
  onStop?: () => Promise<boolean | void> | boolean | void
}>()
const emit = defineEmits<{
  /** One of Nexa's own commands (lib/chat-commands.ts), in a chat only: the chat runs it, the CLI never sees it. */
  command: [input: { command: AppCommand; args: string }]
  /** A command typed in the shell mode (`!`): Nexa runs it, the CLI hears of it once it ended or with the next prompt. */
  shell: [command: string]
  /** Text put in from elsewhere (a file mentioned in the tree, review comments): it wants to be seen. */
  inserted: []
  'update:provider': [ProviderId]
  'update:account': [string]
  'update:model': [string]
  'update:effort': [string]
  'update:mode': [PermissionMode]
  'update:ultracode': [boolean]
  'update:team': [boolean]
  'update:dirs': [string[]]
}>()
const settings = useSettingsStore()
const providers = useProvidersStore()
const accounts = useAccountsStore()

const composer = useComposerStore()
/** In a chat of another device: its files and folders are there, not here. */
const device = useDevice()
/**
 * Another device that lets this one prompt but not more: how an open chat's agent runs (CLI, account,
 * model, effort, mode) stays as it is set there. A new chat may still pick them (`sessions:create`).
 */
const devices = useDevicesStore()
const agentLocked = computed(() => !!props.sessionId && !devices.can(device, 'full'))
const { relative, root: projectRoot } = useProjectPath()
/** The other chats, named with `#` for the agent's chat tools. */
const chatRefs = useChatRefs(() => props.sessionId)
const text = ref('')
const images = ref<string[]>([])
const input = ref<HTMLTextAreaElement | null>(null)
/** The attached picture shown large; null while none is. */
const viewing = ref<number | null>(null)

/** `!` typed at the start: the line is a command for the shell, not a prompt (the `!` itself isn't kept). */
const shellMode = ref(false)
const SHELL_NAMES = { powershell: 'PowerShell', gitbash: 'Git Bash', cmd: 'cmd' } as const
const shellName = computed(() => (isWindows ? SHELL_NAMES[settings.settings.chat.shell] : 'Shell'))
/** A new chat has no answer to go on from: there the agent hears of the command with the first prompt. */
const shellTip = computed(() => {
  const name = PROVIDERS[props.provider].name
  return props.sessionId && settings.settings.chat.shellContinues
    ? `Nexa führt den Befehl aus; ist er fertig, macht ${name} mit Befehl und Ausgabe weiter.`
    : `Nexa führt den Befehl aus; ${name} bekommt ihn samt Ausgabe mit dem nächsten Prompt.`
})

const canSend = computed(() => !props.disabled && (text.value.trim().length > 0 || (!shellMode.value && images.value.length > 0)))
/** The guess at the next prompt stands in the field while nothing is written there. */
const suggested = computed(() => (!props.busy && !shellMode.value && !dictating.value && !text.value && !images.value.length ? props.suggestion?.trim() || null : null))
const placeholder = computed(() => {
  if (dictating.value) return 'Sprich jetzt …'
  if (shellMode.value) return `Befehl in ${shellName.value} ausführen …`
  if (suggested.value) return suggested.value
  // A message now would only wait behind the question: the agent goes on once it is answered.
  if (waiting.value) return 'Der Agent wartet auf deine Antwort im Chat …'
  return props.busy ? 'Nachricht senden, während der Agent arbeitet …' : `Nachricht an ${PROVIDERS[props.provider].name} …`
})
const sendHint = computed(() => (settings.settings.chat.enterSends ? 'Senden (Enter)' : 'Senden (Strg+Enter)'))

/** Tab (or → in the empty field) writes the guess into the field, to send as it is or change first. */
function takeSuggestion(): void {
  if (!suggested.value) return
  text.value = suggested.value
  void nextTick(() => {
    const el = input.value
    el?.setSelectionRange(text.value.length, text.value.length)
    resize()
  })
}

function leaveShellMode(): void {
  shellMode.value = false
  void nextTick(() => input.value?.focus())
}

// ── Voice input: the words go in at the cursor while they are heard ──

/** Where the take writes: the text around the cursor when it started. */
let voiceAt: VoiceAnchor | null = null
/** The take's closed utterances, and the one still being heard. */
const heard: string[] = []
let hearing = ''

const voice = useVoiceInput({
  transcript: (words, final) => {
    if (!voiceAt) return
    if (final) {
      heard.push(words)
      hearing = ''
    } else {
      hearing = words
    }
    const next = withSpoken(voiceAt, spokenText(heard, hearing))
    text.value = next.text
    void nextTick(() => {
      resize()
      input.value?.setSelectionRange(next.cursor, next.cursor)
    })
  },
  // „Automatisch beenden“: done talking counts as a click on the microphone.
  paused: () => void finishVoice(),
})
const { state: voiceState, levels: voiceLevels } = voice
/** A take runs: the field only shows what is heard until it ends. */
const dictating = computed(() => voiceState.value !== 'idle')
/** Only with a Claude login: there is no other recognition, also not in Codex chats. */
const voiceReady = computed(() =>
  voiceAvailable(accounts.accounts, settings.settings.chat.voiceAccount, settings.settings.claude.enabled),
)

async function startVoice(): Promise<void> {
  if (props.disabled || dictating.value || !voiceReady.value) return
  const el = input.value
  const end = text.value.length
  voiceAt = voiceAnchor(text.value, el?.selectionStart ?? end, el?.selectionEnd ?? end)
  heard.length = 0
  hearing = ''
  closeSuggest()
  el?.focus()
  // The project's name is a word the recognition wouldn't guess.
  const project = projectRoot.value ? folderName(projectRoot.value) : null
  const { voiceMicrophone, voiceAutoStop } = settings.settings.chat
  await voice.start({ account: props.account, keyterms: project ? [project] : [] }, { microphone: voiceMicrophone, pause: voiceAutoStop })
}

/** The end under way: a second click, Enter or the pause waits for it instead of dropping its last words. */
let stopping: Promise<boolean> | null = null

/** Ends the take; `true` when it ended well and heard something. */
function stopVoice(): Promise<boolean> {
  stopping ??= (async () => {
    const ended = await voice.stop()
    const said = spokenText(heard, hearing) !== ''
    voiceAt = null
    input.value?.focus()
    return ended && said
  })().finally(() => (stopping = null))
  return stopping
}

/** The take is done (microphone, Strg+M, a pause): with „Automatisch abschicken“ the prompt goes too. */
async function finishVoice(): Promise<void> {
  if ((await stopVoice()) && settings.settings.chat.voiceAutoSend) send()
}

function toggleVoice(): void {
  if (dictating.value) void finishVoice()
  else void startVoice()
}

/** Sends; a take still running ends first, and its last words go along. */
function submit(): void {
  if (!dictating.value) return send()
  void stopVoice().then(() => send())
}

watch(
  () => props.draftKey,
  (next, previous) => {
    if (previous) {
      // A take belongs to the chat it was started in; what it wrote stays in that chat's draft.
      voice.cancel()
      composer.saveDraft(previous, { text: text.value, images: images.value })
      composer.detach(previous, insertText)
    }
    const draft = next ? composer.draftOf(next) : undefined
    text.value = draft?.text ?? ''
    images.value = draft?.images ? [...draft.images] : []
    shellMode.value = false
    if (next) composer.attach(next, insertText, readDraft, takeBack)
    // The first draft comes with the composer; focus waits for onMounted then.
    if (previous === undefined) return
    void nextTick(() => {
      resize()
      input.value?.focus()
    })
  },
  { immediate: true },
)

onMounted(() => {
  resize()
  if (props.autofocus) input.value?.focus()
})

/** Gone from the window: a prompt that comes back finds no field here. */
let unmounted = false

// Unsent words survive the chat being closed (the start page, another view).
onBeforeUnmount(() => {
  unmounted = true
  if (!props.draftKey) return
  composer.saveDraft(props.draftKey, { text: text.value, images: images.value })
  composer.detach(props.draftKey, insertText)
})

/** What the field holds now, for a chat that moves to another window with what is written. */
function readDraft(): { text: string; images: string[] } {
  return { text: text.value, images: [...images.value] }
}

/** A prompt of the chat shown here that didn't go: back into the field, before what was written since. */
function takeBack(draft: Draft): void {
  voice.cancel()
  const back = returnedDraft(draft, { text: text.value, images: images.value })
  text.value = back.text
  images.value = back.images
  if (props.draftKey) composer.saveDraft(props.draftKey, back)
  void nextTick(() => {
    resize()
    input.value?.focus()
  })
}

/** Puts text at the cursor (a file mentioned in the tree, review comments), with a space before it. */
function insertText(snippet: string): void {
  // The take would write over it with the words it heard.
  voice.cancel()
  const el = input.value
  const start = el?.selectionStart ?? text.value.length
  const end = el?.selectionEnd ?? text.value.length
  const before = text.value.slice(0, start)
  const gap = before && !/\s$/.test(before) ? ' ' : ''
  text.value = `${before}${gap}${snippet}${text.value.slice(end)}`
  const cursor = before.length + gap.length + snippet.length
  closeSuggest()
  // First, so whatever hides the composer goes before it takes the keyboard.
  emit('inserted')
  void nextTick(() => {
    resize()
    input.value?.focus()
    input.value?.setSelectionRange(cursor, cursor)
  })
}

function resize(): void {
  const el = input.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.4)}px`
}

// ── Other chats named with `#`, marked behind the field's text ──

const mirror = ref<HTMLElement | null>(null)

/** The text split where it names another chat (`id`); null while it names none, so there is nothing to draw. */
const marked = computed(() => {
  const value = text.value
  if (shellMode.value || !chatRefs.enabled.value || !value.includes('#')) return null
  const spans = findChatRefs(value, chatRefs.resolve)
  if (!spans.length) return null
  const parts: { text: string; id?: string }[] = []
  let at = 0
  for (const span of spans) {
    if (span.start > at) parts.push({ text: value.slice(at, span.start) })
    parts.push({ text: value.slice(span.start, span.end), id: span.target })
    at = span.end
  }
  // A line break at the end is a line of its own in the field, but not in a block without text after it.
  parts.push({ text: `${value.slice(at)}​` })
  return parts
})

// A click in the field places the cursor; with Strg (⌘) held, one on a mark opens its chat, as a link
// in an editor. The marks lie under the field: they are found by where they are.
const MOD_KEY = window.api.platform === 'darwin' ? '⌘' : 'Strg'
const hoverChat = ref<string | null>(null)
const modHeld = ref(false)
const hotChat = computed(() => (modHeld.value ? hoverChat.value : null))

function markAt(x: number, y: number): HTMLElement | null {
  for (const mark of mirror.value?.querySelectorAll<HTMLElement>('mark[data-chat]') ?? []) {
    for (const rect of mark.getClientRects()) if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return mark
  }
  return null
}

function onPointer(event: MouseEvent): void {
  modHeld.value = event.ctrlKey || event.metaKey
  const mark = marked.value ? markAt(event.clientX, event.clientY) : null
  hoverChat.value = mark?.dataset.chat ?? null
  const title = hoverChat.value ? chatRefs.title(hoverChat.value) : null
  tooltipAt(mark, title ? `${MOD_KEY}+Klick öffnet „${title}“` : '')
}

function leaveMarks(): void {
  hoverChat.value = null
  tooltipAt(null)
}

function onPointerDown(event: MouseEvent): void {
  if (event.button !== 0 || !(event.ctrlKey || event.metaKey) || !marked.value) return
  const chat = markAt(event.clientX, event.clientY)?.dataset.chat
  if (!chat) return
  event.preventDefault()
  leaveMarks()
  chatRefs.open(chat)
}

/** Strg pressed or let go over a mark, without the pointer moving. */
function onModKey(event: KeyboardEvent): void {
  modHeld.value = event.ctrlKey || event.metaKey
}
const releaseMod = () => (modHeld.value = false)
onMounted(() => {
  window.addEventListener('keydown', onModKey)
  window.addEventListener('keyup', onModKey)
  window.addEventListener('blur', releaseMod)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onModKey)
  window.removeEventListener('keyup', onModKey)
  window.removeEventListener('blur', releaseMod)
  tooltipAt(null)
})

/**
 * The marks stay under their words: scrolled as the field, and with a scroll bar of its own while the
 * field has one (hidden behind it), so that its lines are as wide to the fraction of a pixel and break
 * where the field's do. Computing the width instead goes wrong once zoomed: offsetWidth and clientWidth
 * are whole pixels, the scroll bar then isn't.
 */
function syncMirror(): void {
  const el = input.value
  const back = mirror.value
  if (!el || !back) return
  back.style.overflowY = el.offsetWidth > el.clientWidth ? 'scroll' : 'hidden'
  back.scrollTop = el.scrollTop
}
watch(marked, () => void nextTick(syncMirror))
// Another width can bring or take the scroll bar without the text changing.
const fieldSize = new ResizeObserver(() => syncMirror())
onMounted(() => input.value && fieldSize.observe(input.value))
onBeforeUnmount(() => fieldSize.disconnect())

// ── The user's prompt templates (`/name`, the „+“ menu) ──

const ui = useUiStore()
const { templates, fill } = usePromptTemplates(projectRoot)
/** Placeholders of the templates put in that are for the user to fill; others in the text are meant as written. */
const placeholders = ref<string[]>([])
const openPlaceholders = computed(() => (placeholders.value.length ? placeholdersOf(text.value).filter((name) => placeholders.value.includes(name)).length : 0))

/** Selects the next placeholder left open, so that typing fills it; false when there is none. */
function selectPlaceholder(from: number): boolean {
  const next = nextPlaceholder(text.value, placeholders.value, from)
  const el = input.value
  if (!next || !el) return false
  el.focus()
  el.setSelectionRange(next.start, next.end)
  return true
}

/** The filled text in place of `from`–`to`, at its first open placeholder or behind it. */
async function putTemplate(filled: FilledTemplate, from: number, to: number): Promise<void> {
  text.value = text.value.slice(0, from) + filled.text + text.value.slice(to)
  placeholders.value = [...new Set([...placeholders.value, ...filled.open])]
  walk = null
  await nextTick()
  resize()
  if (selectPlaceholder(from) && filled.open.length) return
  const end = from + filled.text.length
  input.value?.focus()
  input.value?.setSelectionRange(end, end)
}

/** Fills a template; null when the field moved on meanwhile (another chat, something typed). */
async function filledFor(template: PromptTemplate, args: string): Promise<FilledTemplate | null> {
  const before = [props.draftKey, text.value]
  const filled = await fill(template, args)
  return !unmounted && props.draftKey === before[0] && text.value === before[1] ? filled : null
}

async function insertTemplate(template: PromptTemplate, from: number, to: number): Promise<void> {
  const filled = await filledFor(template, '')
  if (filled) await putTemplate(filled, from, to)
}

/** From the „+“ menu: at the cursor, on lines of its own beside what is written. */
function pickTemplate(template: PromptTemplate): void {
  voice.cancel()
  shellMode.value = false
  const from = input.value?.selectionStart ?? text.value.length
  void insertTemplate(template, from, input.value?.selectionEnd ?? from)
}

function manageTemplates(): void {
  if (templates.value.length) ui.openSettings('chat', 'chat.templates')
  else ui.templateRequest = { edit: null, template: {} }
}

/** `/name …` sent: with nothing left open its text goes at once, else into the field first. */
async function callTemplate(template: PromptTemplate, args: string): Promise<void> {
  const filled = await filledFor(template, args)
  if (!filled) return
  if (filled.open.length) return putTemplate(filled, 0, text.value.length)
  text.value = filled.text
  send({ filled: true })
}

// ── Completing commands, skills and files at the cursor ──

const trigger = ref<SuggestTrigger | null>(null)
const active = ref(0)
const cliCommands = shallowRef<CommandOption[]>([])
/** In a chat, Nexa's own commands first, then the user's templates; they are there at once, the CLI's come when it answered. */
const commandList = computed(() =>
  mergeCommands([...(props.sessionId ? appCommandOptions(props.provider) : []), ...templateOptions(templates.value)], cliCommands.value),
)
const fileList = shallowRef<readonly string[]>([])
const suggestLoading = ref(false)
/** The trigger closed with Esc: it stays closed until another one is typed. */
let dismissed: { kind: SuggestTrigger['kind']; from: number } | null = null
let loadToken = 0

const suggestions = computed<Suggestion[]>(() => {
  const t = trigger.value
  if (!t) return []
  if (t.kind === 'file') return findPaths(fileList.value, t.query).map((entry) => ({ type: 'file', ...entry }))
  if (t.kind === 'chat') return filterChats(chatRefs.choices.value, t.query).map((chat) => ({ type: 'chat', chat }))
  return filterCommands(commandList.value, t.query, t.kind === 'skill' ? 'skill' : undefined).map((option) => ({ type: 'command', option }))
})
/** Open while something fits (or is still coming): with nothing to offer, Enter sends as always. */
const suggesting = computed(() => !!trigger.value && (suggestions.value.length > 0 || suggestLoading.value))

function closeSuggest(): void {
  trigger.value = null
  suggestLoading.value = false
}

function updateSuggest(): void {
  const el = input.value
  if (!el || props.disabled || shellMode.value || el.selectionStart !== el.selectionEnd || document.activeElement !== el) return closeSuggest()
  const next = triggerAt(text.value, el.selectionStart, props.provider, { chats: chatRefs.enabled.value })
  if (next && dismissed?.kind === next.kind && dismissed.from === next.from) return closeSuggest()
  dismissed = null
  if (!next) return closeSuggest()
  const before = trigger.value
  trigger.value = next
  if (!before || before.kind !== next.kind || before.from !== next.from) {
    active.value = 0
    void loadSuggestions(next.kind)
  } else if (before.query !== next.query) {
    active.value = 0
  }
}

async function loadSuggestions(kind: SuggestTrigger['kind']): Promise<void> {
  const token = ++loadToken
  // The chats are in the store already.
  if (kind === 'chat') {
    suggestLoading.value = false
    return
  }
  suggestLoading.value = true
  try {
    if (kind === 'file') {
      const root = projectRoot.value
      const list = root ? await composer.filesOf(root, device) : []
      if (token === loadToken) fileList.value = list
    } else {
      const list = await providers.commands(props.provider, props.account, projectRoot.value)
      if (token === loadToken) cliCommands.value = list
    }
  } finally {
    if (token === loadToken) suggestLoading.value = false
  }
}

function pickSuggestion(index: number): void {
  const t = trigger.value
  const item = suggestions.value[index]
  if (!t || !item) return
  // A template puts its text in place of the command at once, to be filled in and read before it goes.
  const template = item.type === 'command' && item.option.kind === 'template' ? templates.value.find((x) => x.name === item.option.name) : undefined
  if (template) {
    closeSuggest()
    void insertTemplate(template, t.from, t.to)
    return
  }
  const next = applySuggestion(text.value, t, item)
  text.value = next.text
  closeSuggest()
  void nextTick(() => {
    resize()
    input.value?.focus()
    input.value?.setSelectionRange(next.cursor, next.cursor)
    // A folder goes on with its entries.
    updateSuggest()
  })
}

/** The keys of the open list; true when the key was its. */
function suggestKey(event: KeyboardEvent): boolean {
  if (!suggesting.value || event.isComposing) return false
  const count = suggestions.value.length
  const plain = !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && plain) {
    if (count) active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
  } else if ((event.key === 'Enter' || event.key === 'Tab') && plain) {
    if (!count) return false
    // What is typed out in full goes with Enter (a command runs, as in the CLI); Tab only completes.
    if (event.key === 'Enter' && trigger.value && typedOut(text.value, trigger.value, suggestions.value[active.value])) {
      closeSuggest()
      return false
    }
    pickSuggestion(active.value)
  } else if (event.key === 'Escape') {
    // Only the list closes; the chat's Esc (stop the agent, close a view) waits for the next one.
    event.stopPropagation()
    if (trigger.value) dismissed = { kind: trigger.value.kind, from: trigger.value.from }
    closeSuggest()
  } else {
    return false
  }
  event.preventDefault()
  return true
}

// Another chat's draft: what was being completed belongs to the one before.
watch(() => props.draftKey, closeSuggest)

// ── Earlier prompts with ↑ and ↓, as in a shell ──

const sessions = useSessionsStore()
/** The chat's agent waits for an answer to its question (or a permission). */
const waiting = computed(() => !!props.sessionId && sessions.runtime(props.sessionId).status === 'waiting')

/**
 * The stop was asked for: the button shows it until the turn ends, instead of looking as if nothing
 * happened. A stop that failed (its toast says so) gives the button back; one the CLI doesn't act on,
 * after a while.
 */
const stopAsked = ref(false)
let stopTimer: ReturnType<typeof setTimeout> | undefined
const STOP_WAIT_MS = 10_000

function stopDone(): void {
  stopAsked.value = false
  clearTimeout(stopTimer)
}

function stop(): void {
  if (stopAsked.value) return
  stopAsked.value = true
  clearTimeout(stopTimer)
  stopTimer = setTimeout(stopDone, STOP_WAIT_MS)
  void Promise.resolve(props.onStop?.()).then((stopped) => stopped === false && stopDone(), stopDone)
}

watch(() => [props.busy, props.sessionId] as const, stopDone)
onBeforeUnmount(() => clearTimeout(stopTimer))
/** The walk under way; it ends when something is typed, sent, or ↓ is back at what was written. */
let walk: HistoryWalk | null = null

function earlierPrompts(): string[] {
  if (!props.sessionId) return composer.recentPrompts()
  return promptsOf(sessions.chats.get(props.sessionId)?.items ?? [], sessions.runtime(props.sessionId).queued)
}

/**
 * ↑ on the first line goes back, ↓ on the last forward. Outside a walk ↑ starts only at the very start
 * of the field: in a written draft the first press goes to its start, the second takes it along.
 */
function historyKey(event: KeyboardEvent): boolean {
  if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.isComposing) return false
  if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || shellMode.value || dictating.value) return false
  const el = input.value
  if (!el || el.selectionStart !== el.selectionEnd) return false
  const older = event.key === 'ArrowUp'
  const caret = el.selectionStart
  if (older ? text.value.slice(0, caret).includes('\n') || (!walk && caret !== 0) : !walk || text.value.slice(caret).includes('\n')) return false
  walk ??= { entries: earlierPrompts(), index: -1, draft: text.value }
  const step = stepHistory(walk, older)
  if (!step) {
    if (walk.index === -1) walk = null
    return false
  }
  event.preventDefault()
  walk.index = step.index
  text.value = step.text
  if (step.index === -1) walk = null
  void nextTick(() => {
    resize()
    el.setSelectionRange(text.value.length, text.value.length)
  })
  return true
}

watch(
  () => props.draftKey,
  () => {
    walk = null
    placeholders.value = []
  },
)

// ── Prompts that wait for the agent, back into the field with ↑ to change them, as in Claude Code ──

/** The user's own prompts waiting below the chat; those of other chats' agents aren't theirs to change. */
const ownQueued = computed(() => (props.sessionId ? (sessions.runtime(props.sessionId).queued ?? []).filter(isOwnPrompt) : []))
let recalling = false

/** ↑ at the very start of the field, before a walk through earlier prompts, while prompts wait. */
function recallKey(event: KeyboardEvent): boolean {
  if (event.key !== 'ArrowUp' || event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false
  if (walk || shellMode.value || dictating.value || !props.sessionId || !ownQueued.value.length) return false
  const el = input.value
  if (!el || el.selectionStart !== 0 || el.selectionEnd !== 0) return false
  event.preventDefault()
  void recallQueued(props.sessionId)
  return true
}

/** The waiting prompts leave the queue (the CLI lets go of them) and come back ahead of what is written. */
async function recallQueued(sessionId: string): Promise<void> {
  if (recalling) return
  recalling = true
  const key = props.draftKey
  try {
    const back = await attempt(() => sessions.withdrawQueued(sessionId), 'Wartende Nachrichten ließen sich nicht zurückholen')
    if (!back) return
    if (!back.length) {
      toast(`${PROVIDERS[props.provider].name} hat die Nachricht schon aufgenommen`)
      return
    }
    // Another chat is open by now: what came back goes into the draft of the one it waited in.
    if (key && key !== props.draftKey) {
      const draft = composer.draftOf(key)
      const next = withRecalled({ text: draft?.text ?? '', images: draft?.images ?? [] }, back)
      composer.saveDraft(key, { text: next.text, images: next.images })
      return
    }
    const next = withRecalled({ text: text.value, images: images.value }, back)
    text.value = next.text
    images.value = next.images
    if (key) composer.saveDraft(key, { text: next.text, images: [...next.images] })
    await nextTick()
    resize()
    input.value?.focus()
    input.value?.setSelectionRange(next.caret, next.caret)
  } finally {
    recalling = false
  }
}

// Another CLI, account or folder has other commands.
watch(
  () => [props.provider, props.account, projectRoot.value] as const,
  () => {
    cliCommands.value = []
    closeSuggest()
  },
)

// ── Model, effort, Ultracode and permission mode behind the gear ──

const settingsOpen = ref(false)
const defaults = ref<ModelDefaults | null>(null)
/** Asked once the composer is used: Claude Code answers from a short start of its own. */
const warm = ref(false)

watch(
  () => [warm.value || settingsOpen.value, props.provider, props.account, props.model] as const,
  async ([wanted, provider, account, model]) => {
    if (!wanted) return
    const answer = await providers.modelDefaults(provider, account, model)
    if (provider === props.provider && account === props.account && model === props.model) defaults.value = answer
  },
  { immediate: true },
)

function onFocus(): void {
  if (warm.value) return
  warm.value = true
  // The commands are ready by the time `/` is typed.
  void providers.commands(props.provider, props.account, projectRoot.value)
}

/** What differs from the usual stays in sight with the panel closed. */
const chips = computed(() => {
  const list: { label: string; class: string }[] = []
  const effort = props.effort
  if (effort && effort !== defaults.value?.effort) list.push({ label: effortLabel(effort), class: effortTone(effort).text })
  if (props.provider === 'claude' && defaults.value?.ultracode?.available && (props.ultracode ?? defaults.value.ultracode.on)) {
    list.push({ label: 'Ultracode', class: 'text-foreground' })
  }
  if (props.mode === 'full') list.push({ label: PERMISSION_MODES.full.label, class: 'text-destructive' })
  if (props.mode === 'plan') list.push({ label: PERMISSION_MODES.plan.label, class: 'text-primary' })
  return list
})

/** `filled`: the text is a template's already, no call of one; `anyway`: with placeholders left open. */
function send(options: { filled?: boolean; anyway?: boolean } = {}): void {
  if (!canSend.value) return
  if (shellMode.value) {
    const command = text.value.trim()
    text.value = ''
    // Back to prompts, as Claude Code does: a second command starts with `!` again.
    shellMode.value = false
    if (props.draftKey) composer.saveDraft(props.draftKey, { text: '', images: [...images.value] })
    void nextTick(resize)
    emit('shell', command)
    return
  }
  const command = props.sessionId ? appCommandOf(text.value, props.provider) : null
  const called = !command && !options.filled ? templateOf(text.value, templates.value) : null
  if (called) {
    closeSuggest()
    void callTemplate(called.template, called.args)
    return
  }
  if (openPlaceholders.value && !options.anyway) {
    selectPlaceholder(0)
    toast(openPlaceholders.value === 1 ? 'Ein Platzhalter ist noch offen' : `${openPlaceholders.value} Platzhalter sind noch offen`, {
      id: 'template-open',
      description: 'Tab springt von einem zum nächsten.',
      action: { label: 'Trotzdem senden', onClick: () => send({ filled: true, anyway: true }) },
    })
    return
  }
  toast.dismiss('template-open')
  placeholders.value = []
  const input = { text: text.value.trim(), images: [...images.value] }
  composer.remember(input.text)
  walk = null
  text.value = ''
  // Attached pictures wait for the next prompt when a command goes instead.
  if (!command) images.value = []
  closeSuggest()
  if (props.draftKey) composer.saveDraft(props.draftKey, { text: '', images: [...images.value] })
  void nextTick(resize)
  // Last: a command may put something into the field itself (`/help` the list of commands).
  if (command) emit('command', command)
  else void deliver(input, props.draftKey)
}

/**
 * Hands the prompt on; one that didn't go (the CLI is off, the chat paused, no account) comes back to
 * the chat it was written for, wherever that is shown by then, or into this field without a chat.
 */
async function deliver(prompt: Draft, key: string | undefined): Promise<void> {
  const sent = await Promise.resolve(props.onSend?.(prompt)).catch(() => false)
  if (sent !== false) return
  if (key) composer.giveBack(key, prompt)
  else if (!unmounted) takeBack(prompt)
}

function onInput(event: Event): void {
  // What was taken from the history and changed is a draft of its own now.
  walk = null
  // The marks move with the text; the pointer finds them again when it moves.
  if (hoverChat.value) leaveMarks()
  // `!` typed at the start of the line switches to the shell mode. Not pasted text that starts with
  // one (a Markdown picture `![…](…)`, „!important“): that is meant as written.
  const typed = event instanceof InputEvent && event.inputType === 'insertText' && event.data === '!'
  const el = input.value
  if (!shellMode.value && typed && text.value.startsWith('!') && el?.selectionStart === 1) {
    shellMode.value = true
    text.value = text.value.slice(1)
    void nextTick(() => el.setSelectionRange(0, 0))
  }
  resize()
  updateSuggest()
}

function onKeydown(event: KeyboardEvent): void {
  const ctrlOnly = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey
  if (ctrlOnly && event.key.toLowerCase() === 'm' && !shellMode.value) {
    event.preventDefault()
    toggleVoice()
    return
  }
  if (dictating.value && event.key === 'Escape') {
    // Ends the take (its words stay), not the agent's turn; never sends, also with „Automatisch abschicken“.
    event.preventDefault()
    event.stopPropagation()
    void stopVoice()
    return
  }
  if (suggestKey(event)) return
  if (event.key === 'Tab' && openPlaceholders.value && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing) {
    event.preventDefault()
    selectPlaceholder(input.value?.selectionEnd ?? 0)
    return
  }
  // → as well: the guess stands where the cursor would go, as in a shell's completion.
  if ((event.key === 'Tab' || event.key === 'ArrowRight') && suggested.value && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault()
    takeSuggestion()
    return
  }
  if (recallKey(event) || historyKey(event)) return
  if (shellMode.value) {
    const el = input.value
    const atStart = !!el && el.selectionStart === 0 && el.selectionEnd === 0
    // Backspace before the first letter takes the `!` away, Esc the mode (not the agent's turn).
    if ((event.key === 'Backspace' && atStart) || event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      leaveShellMode()
      return
    }
  }
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'u') {
    event.preventDefault()
    void pickFiles()
    return
  }
  if (event.key !== 'Enter' || event.isComposing) return
  const enterSends = settings.settings.chat.enterSends
  if ((enterSends && !event.shiftKey) || (!enterSends && (event.ctrlKey || event.metaKey))) {
    event.preventDefault()
    submit()
  }
}

async function addImageFile(file: File): Promise<void> {
  const path = window.api.app.pathForFile(file)
  if (path) {
    images.value.push(path)
    return
  }
  const saved = await attempt(async () => window.api.app.saveImage(new Uint8Array(await file.arrayBuffer()), file.type), 'Bild konnte nicht angehängt werden')
  if (saved) images.value.push(saved)
}

/**
 * Files pasted or dropped from outside (Explorer, Finder): pictures are attached, the others mentioned,
 * as from the dialog (Strg+U). False when there were none.
 */
function addFiles(files: File[]): boolean {
  if (!files.length) return false
  const others: string[] = []
  for (const file of files) {
    if (file.type.startsWith('image/')) void addImageFile(file)
    else {
      const path = window.api.app.pathForFile(file)
      if (path) others.push(path)
    }
  }
  if (others.length && device) {
    toast('Nur Bilder gehen mit', { description: 'Der Agent arbeitet auf dem anderen Gerät, Dateien von diesem kennt er nicht.' })
  } else if (others.length) {
    mentionPaths(others)
  }
  return true
}

function onPaste(event: ClipboardEvent): void {
  if (addFiles([...(event.clipboardData?.files ?? [])])) event.preventDefault()
}

// ── Files dropped anywhere on the chat or the start page (`data-drop-zone`), not only on the field ──

const card = ref<HTMLElement | null>(null)
const dropZone = ref<HTMLElement | null>(null)
onMounted(() => (dropZone.value = card.value?.closest<HTMLElement>('[data-drop-zone]') ?? card.value))
const { over: dragging, types: dragged } = useDropZone(dropZone, {
  accepts: (types) => !props.disabled && (types.includes('Files') || types.includes(FILE_TREE_DRAG_TYPE)),
  drop: onDrop,
})
const dropHint = computed(() => {
  if (dragged.value.includes(FILE_TREE_DRAG_TYPE)) return 'Loslassen erwähnt die Datei'
  return device ? 'Loslassen hängt Bilder an' : 'Loslassen hängt Bilder an und erwähnt Dateien'
})

function onDrop(data: DataTransfer): void {
  // An entry of the file tree becomes a mention of it, relative to the project.
  const treePath = data.getData(FILE_TREE_DRAG_TYPE)
  if (treePath) {
    insertText(mentionOf(relative(treePath)))
    return
  }
  // Folders come among the files, without a type; only the entry tells, and only during the event.
  const dirs = new Set<string>()
  for (const item of data.items) {
    const file = item.kind === 'file' && item.webkitGetAsEntry()?.isDirectory ? item.getAsFile() : null
    const path = file && window.api.app.pathForFile(file)
    if (path) dirs.add(path)
  }
  const files = [...data.files]
  // A chat works in them from now on; on the start page there is none yet, so they are mentioned.
  if (!dirs.size || !props.sessionId || device) return void addFiles(files)
  emit('update:dirs', [...new Set([...(props.dirs ?? []), ...dirs])])
  addFiles(files.filter((file) => !dirs.has(window.api.app.pathForFile(file))))
}

/** Mentions of files at the cursor, relative to the project where they are in it. */
function mentionPaths(paths: string[]): void {
  insertText(paths.map((p) => mentionOf(relative(p)).trimEnd()).join(' ') + ' ')
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp)$/i

/** Files from the dialog: pictures are attached, the others mentioned (relative to the project, where they are in it). */
async function pickFiles(): Promise<void> {
  const picked = await attempt(() => window.api.app.pickFiles(projectRoot.value ?? undefined))
  if (!picked?.length) return
  const others: string[] = []
  for (const path of picked) {
    if (IMAGE_EXTENSIONS.test(path)) images.value.push(path)
    // A file of this device means nothing to an agent on another one; pictures go there with the prompt.
    else if (!device) others.push(path)
  }
  if (others.length) mentionPaths(others)
  else void nextTick(() => input.value?.focus())
}

/** Another folder for the agent to work in (the chat's, kept with it). */
async function addFolder(): Promise<void> {
  const dir = await attempt(() => window.api.app.pickDirectory(projectRoot.value ?? undefined))
  if (!dir || props.dirs?.includes(dir)) return
  emit('update:dirs', [...(props.dirs ?? []), dir])
}

function removeFolder(dir: string): void {
  emit(
    'update:dirs',
    (props.dirs ?? []).filter((d) => d !== dir),
  )
}

/** The commands' list, as if `/` was typed at the start. */
function startCommand(): void {
  if (!text.value.startsWith('/')) text.value = `/${text.value}`
  void nextTick(() => {
    resize()
    input.value?.focus()
    input.value?.setSelectionRange(1, 1)
    updateSuggest()
  })
}

const folderName = (dir: string) => dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir

const addMenu = ref<InstanceType<typeof ComposerAddMenu> | null>(null)

defineExpose({
  focus: () => input.value?.focus(),
  openSettings: () => (settingsOpen.value = true),
  openConnectors: () => addMenu.value?.openConnectors(),
  showCommands: () => {
    text.value = ''
    startCommand()
  },
  addFolder: () => void addFolder(),
})
</script>

<template>
  <div
    ref="card"
    data-composer
    :class="
      cn(
        'relative flex flex-col rounded-2xl border transition-colors focus-within:border-ring/60',
        floating ? 'bg-card/40 shadow-lg shadow-black/15 backdrop-blur-lg' : 'bg-card shadow-lg shadow-black/5',
        shellMode && 'border-(--tool-shell)/70 focus-within:border-(--tool-shell)',
      )
    "
  >
    <Teleport v-if="dropZone && dragging" :to="dropZone">
      <div class="pointer-events-none absolute inset-2 z-50 flex animate-in items-center justify-center rounded-xl border-2 border-dashed border-primary/70 bg-popover/85 duration-100 fade-in">
        <p class="flex items-center gap-2 text-sm font-medium"><PaperclipIcon class="size-4 text-primary" /> {{ dropHint }}</p>
      </div>
    </Teleport>
    <ComposerSuggest
      v-if="suggesting && trigger"
      class="absolute inset-x-0 bottom-full z-30 mb-2"
      :kind="trigger.kind"
      :items="suggestions"
      :active="active"
      :loading="suggestLoading"
      @hover="active = $event"
      @pick="pickSuggestion"
    />
    <!-- Folders added to the chat: the agent works in them too, until they are taken out. -->
    <div v-if="dirs?.length" class="flex flex-wrap gap-1.5 px-3 pt-3">
      <span
        v-for="dir in dirs"
        :key="dir"
        class="flex max-w-60 items-center gap-1.5 rounded-md border bg-background/40 py-0.5 pr-1 pl-2 text-3sm"
        v-tooltip="`${dir} – der Agent arbeitet auch in diesem Ordner`"
      >
        <FolderIcon class="size-3.5 shrink-0 text-muted-foreground" />
        <span class="truncate">{{ folderName(dir) }}</span>
        <button type="button" class="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" :aria-label="`${folderName(dir)} entfernen`" v-tooltip="`${folderName(dir)} entfernen`" @click="removeFolder(dir)">
          <XIcon class="size-3" />
        </button>
      </span>
    </div>
    <div v-if="images.length" class="flex flex-wrap gap-2 px-3 pt-3">
      <div v-for="(image, i) in images" :key="image" class="group/img relative">
        <button type="button" class="block cursor-zoom-in rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50" aria-label="Bild groß ansehen" @click="viewing = i">
          <img :src="fileImageUrl(image)" alt="" draggable="false" class="size-16 rounded-lg border object-cover" />
        </button>
        <button
          type="button"
          class="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border bg-popover opacity-0 transition-opacity outline-none group-hover/img:opacity-100 focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-label="Bild entfernen" v-tooltip="'Bild entfernen'"
          @click="images.splice(i, 1)"
        >
          <XIcon class="size-3" />
        </button>
      </div>
    </div>
    <div class="relative flex">
      <!-- The same text, transparent, behind the field: only the marks of the chats named with `#` show. -->
      <div
        v-if="marked"
        ref="mirror"
        aria-hidden="true"
        class="composer-mirror pointer-events-none absolute inset-0 overflow-hidden px-4 pt-3.5 pb-2 text-md leading-relaxed [overflow-wrap:break-word] whitespace-pre-wrap text-transparent select-none"
      >
        <template v-for="(part, i) in marked" :key="i"><mark v-if="part.id" class="chat-ref-mark" :data-chat="part.id" :data-hot="part.id === hotChat || undefined">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>
      </div>
      <!-- The mode's mark where the `!` was typed; a click on it goes back to prompts. -->
      <button
        v-if="shellMode"
        type="button"
        class="shrink-0 self-start pt-3.5 pl-4 font-mono text-md leading-relaxed font-semibold text-(--tool-shell)"
        aria-label="Shell-Modus beenden"
        v-tooltip="'Shell-Modus beenden (Esc)'"
        @click="leaveShellMode"
      >
        !
      </button>
      <textarea
        ref="input"
        v-model="text"
        data-composer-input
        :data-markdown="!shellMode || undefined"
        rows="1"
        :placeholder="placeholder"
        :disabled="disabled"
        :readonly="dictating"
        :spellcheck="!shellMode && !dictating"
        :class="
          cn(
            'relative max-h-[40vh] min-h-12 w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-md leading-relaxed outline-none placeholder:text-muted-foreground',
            shellMode && 'pl-2 font-mono text-md',
            suggested && 'pr-24',
            hotChat && 'cursor-pointer',
          )
        "
        @input="onInput"
        @keydown="onKeydown"
        @keyup="updateSuggest"
        @click="updateSuggest"
        @focus="onFocus"
        @blur="closeSuggest"
        @paste="onPaste"
        @scroll="syncMirror"
        @mousemove="onPointer"
        @mouseleave="leaveMarks"
        @mousedown="onPointerDown"
      />
      <!-- The guess is the placeholder; this says how to take it. -->
      <span v-if="suggested" class="pointer-events-none absolute top-3.5 right-4 flex h-[1.65em] items-center gap-1 text-2xs text-muted-foreground">
        <Kbd>Tab</Kbd> übernimmt
      </span>
    </div>
    <p v-if="openPlaceholders && !shellMode" class="flex items-center gap-1.5 px-4 pb-1.5 text-3sm text-muted-foreground">
      {{ openPlaceholders === 1 ? 'Ein Platzhalter offen' : `${openPlaceholders} Platzhalter offen` }} · <Kbd>Tab</Kbd> springt zum nächsten
    </p>
    <!-- Shell mode: what happens with the line, instead of what only matters to prompts. -->
    <div v-if="shellMode" class="flex min-h-9 items-center gap-2 px-4 pb-2 text-3sm text-muted-foreground">
      <TerminalIcon class="size-3.5 shrink-0 text-(--tool-shell)" />
      <span class="shrink-0 font-medium text-(--tool-shell)">Shell-Modus</span>
      <span class="min-w-0 truncate" v-tooltip="shellTip">
        · {{ shellName }} {{ sessionId ? 'im Ordner des Chats' : 'im Projektordner, in einem neuen Chat' }}
      </span>
      <span class="ml-auto shrink-0 text-3sm opacity-80">Esc beendet</span>
      <Button size="icon-sm" :disabled="!canSend" aria-label="Befehl ausführen" v-tooltip="'Befehl ausführen'" class="rounded-full bg-(--tool-shell) text-background hover:bg-(--tool-shell)/85" @click="send()">
        <ArrowUpIcon />
      </Button>
    </div>
    <div v-else class="flex items-center gap-1 px-2 pb-2">
      <ComposerAddMenu ref="addMenu" :session-id="sessionId" :provider="provider" :templates="templates" :disabled="disabled" :team="team" @update:team="emit('update:team', $event)" @template="pickTemplate" @manage-templates="manageTemplates" @files="pickFiles" @folder="addFolder" @commands="startCommand" />
      <ComposerControls
        :provider="provider"
        :account="account"
        :model="model"
        :disabled="agentLocked"
        @update:provider="emit('update:provider', $event)"
        @update:account="emit('update:account', $event)"
      />
      <ComposerPullRequests :dir="projectRoot" :busy="busy" />
      <!-- The gear sits by the send button: what it sets (model, effort, permissions) goes with the prompt. -->
      <div class="ml-auto flex min-w-0 items-center gap-2">
        <!-- While one speaks, the level takes the place of what only matters to typing. -->
        <VoiceMeter v-if="dictating" :levels="voiceLevels" :resting="voiceState === 'finishing'" />
        <template v-else>
          <ContextCard v-if="context?.window" :session-id="sessionId" :provider="provider" :context="context" :busy="busy" :compacting="compacting" />
          <Button
            variant="ghost"
            size="sm"
            :class="cn('min-w-0 gap-1.5 px-2 text-muted-foreground', settingsOpen && 'bg-muted text-foreground')"
            :aria-expanded="settingsOpen"
            aria-label="Modell, Denkaufwand und Freigaben"
            v-tooltip="'Modell, Denkaufwand und Freigaben'"
            @click="settingsOpen = !settingsOpen"
          >
            <SettingsIcon class="size-3.5" />
            <span v-for="chip in chips" :key="chip.label" :class="cn('truncate text-3sm', chip.class)">{{ chip.label }}</span>
            <ChevronDownIcon :class="cn('size-3 opacity-60 transition-transform', settingsOpen && 'rotate-180')" />
          </Button>
        </template>
        <Button
          v-if="voiceReady || dictating"
          variant="ghost"
          size="icon-sm"
          :disabled="disabled && !dictating"
          :aria-pressed="dictating"
          :aria-label="dictating ? 'Spracheingabe beenden' : 'Spracheingabe'"
          v-tooltip="dictating ? 'Spracheingabe beenden (Strg+M)' : 'Spracheingabe (Strg+M)'"
          :class="cn('text-muted-foreground', dictating && 'bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary')"
          @click="toggleVoice"
        >
          <Spinner v-if="voiceState === 'finishing'" class="size-3.5" />
          <!-- Recording: the capsule filled, its stand as lines. -->
          <MicIcon v-else :class="cn('size-4', dictating && '[&_rect]:fill-current')" />
        </Button>
        <Button
          v-if="busy && !canSend && !dictating"
          size="icon-sm"
          variant="secondary"
          :disabled="stopAsked"
          class="rounded-full"
          :aria-label="stopAsked ? 'Wird angehalten' : 'Anhalten'"
          v-tooltip="stopAsked ? 'Wird angehalten …' : 'Anhalten (Esc)'"
          @click="stop"
        >
          <Spinner v-if="stopAsked" class="size-3.5" />
          <SquareIcon v-else class="size-3 fill-current" />
        </Button>
        <!-- Also while the agent works: the chat shows the prompt waiting („Wartet“) until the agent takes it up. -->
        <Button v-else size="icon-sm" :disabled="!canSend" aria-label="Senden" v-tooltip="sendHint" class="rounded-full" @click="submit">
          <ArrowUpIcon />
        </Button>
      </div>
    </div>
    <!-- Opens downwards under the row, inside the card; closed it is out of reach of Tab too. -->
    <div :class="cn('grid transition-[grid-template-rows] duration-200 ease-out', settingsOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')" :inert="!settingsOpen">
      <div class="min-h-0 overflow-hidden">
        <div class="mx-3 mb-2 border-t" />
        <ComposerSettings
          :provider="provider"
          :model="model"
          :effort="effort"
          :mode="mode"
          :ultracode="ultracode"
          :defaults="defaults"
          :disabled="disabled || agentLocked"
          @update:model="emit('update:model', $event)"
          @update:effort="emit('update:effort', $event)"
          @update:mode="emit('update:mode', $event)"
          @update:ultracode="emit('update:ultracode', $event)"
        />
      </div>
    </div>
    <ImageViewer v-model:index="viewing" :images="images" />
  </div>
</template>
