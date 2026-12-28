<script setup lang="ts">
import { BookmarkIcon, ChevronsDownUpIcon, ChevronsUpDownIcon, ClockIcon, FileDiffIcon, FilePlusIcon, PencilIcon, RotateCcwIcon } from '@lucide/vue'
import { createReusableTemplate } from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { bookmarkText, type Bookmark } from '@shared/bookmarks'
import type { UserItem } from '@shared/chat'
import { providerName } from '@shared/providers'
import ImageViewer from '@/components/common/ImageViewer.vue'
import ProviderIcon from '@/components/common/ProviderIcon.vue'
import { Button } from '@/components/ui/button'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { Spinner } from '@/components/ui/spinner'
import { useBookmarks } from '@/composables/useBookmarks'
import { useChatChanges } from '@/composables/useChatChanges'
import { useChatRefs } from '@/composables/useChatRefs'
import { attempt } from '@/lib/errors'
import { foldPrompt } from '@/lib/prompt-fold'
import { fileImageUrl, type ImageSource } from '@/lib/tools'
import { cn } from '@/lib/utils'
import { useDevicesStore } from '@/stores/devices'
import { useServerLinkStore } from '@/stores/server-link'
import { useDevice } from '@/stores/device'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import Markdown from './Markdown.vue'
import MessageActions from './MessageActions.vue'
import MessageMenu from './MessageMenu.vue'

/**
 * A prompt of the user, on the right; the CLI it went to is shown when the session switched. One sent
 * while the agent works waits faded below the chat (`queued`) until the CLI takes it up, then stands
 * in the chat where it did, as any other. Its pictures open large in Nexa's viewer. An `editable` one
 * can be changed in place and sent anew: what came after it goes (`sessions.edit`), while the agent
 * works (`busy`) its answer too. Hovering offers copying, editing and rewinding; a right-click (or „…“
 * there) tells when it was sent and offers the same and more (MessageMenu). A prompt of pictures alone
 * has them as its bubble, with the same. A message from another chat's agent (`from`) is outlined instead of
 * filled and names that chat (with its device, if another one), which it opens; so is one of Nexa's about
 * the chat's helpers (`reports`), which names them. Other chats the prompt
 * names with `#` are marked and open with a click. The last one waiting sends them all now (`sendNow`, how
 * many wait): that stops the turn, and the CLI takes the waiting prompts up at once, together as one
 * turn (Claude Code by itself, Antigravity CLI from Nexa's queue).
 */
const props = defineProps<{
  item: UserItem
  showProvider?: boolean
  queued?: boolean
  sendNow?: number
  sessionId?: string
  editable?: boolean
  busy?: boolean
}>()
const sessions = useSessionsStore()
const settings = useSettingsStore()
const ui = useUiStore()
/** Its files as they were before it (Nexa's checkpoints): rewinding to there. */
const changes = useChatChanges()
/** In a chat of another device, its pictures are there. */
const device = useDevice()
const imageSource = computed<ImageSource | null>(() => (device && props.sessionId ? { device, sessionId: props.sessionId } : null))
const rewindable = computed(() => !props.queued && !!props.sessionId && !!changes?.has(props.item.id))
const bookmarks = useBookmarks()
/** One that waits has no place in the chat yet, and a subagent's thread none to jump to. */
const bookmark = computed<Bookmark | undefined>(() =>
  props.queued || props.item.parentId || !props.item.text.trim() ? undefined : { itemId: props.item.id, kind: 'prompt', text: bookmarkText(props.item.text), ts: props.item.ts },
)
const link = useServerLinkStore()
const devices = useDevicesStore()
/**
 * The chats of the sending chat's device: this window's own for a chat of the same device; for one of
 * another device (`from.device`) that device's, as long as this window shows its chats; else none.
 */
const senderSessions = computed(() => {
  const device = props.item.from?.device
  if (!device) return sessions
  if (device.id === link.state?.instance) return useSessionsStore(null)
  return devices.devices.some((d) => d.id === device.id && d.state === 'ready') ? useSessionsStore(device.id) : null
})
/** The sending chat as it is called now (renamed since, perhaps); gone or out of reach: as it was called then. */
const sender = computed(() => {
  const from = props.item.from
  if (!from) return null
  const meta = senderSessions.value?.get(from.sessionId)
  return { ...from, title: meta?.title ?? from.title, exists: !!meta }
})
const senderTip = computed(() => {
  const s = sender.value
  if (!s) return ''
  if (s.device) return `Vom Agent eines Chats auf „${s.device.name}“ gesendet, nicht von dir.${s.exists ? ' Klicken öffnet ihn.' : ''}`
  return s.exists ? 'Von einem anderen Chat gesendet, nicht von dir. Klicken öffnet ihn.' : 'Von einem anderen Chat gesendet, den es nicht mehr gibt.'
})

function openHelper(id: string): void {
  ui.view = 'chat'
  void attempt(() => sessions.open(id), 'Chat ließ sich nicht öffnen')
}

function openSender(): void {
  const target = senderSessions.value
  if (!sender.value?.exists || !target) return
  ui.view = 'chat'
  void attempt(() => target.open(sender.value!.sessionId), 'Chat ließ sich nicht öffnen')
}

/** The helpers it tells about, as they are called now. */
const helpers = computed(() =>
  (props.item.reports ?? []).map((r) => {
    const meta = sessions.get(r.sessionId)
    return { ...r, title: meta?.title ?? r.title, exists: !!meta }
  }),
)
const byUser = computed(() => !sender.value && !helpers.value.length)

const chatRefs = useChatRefs(() => props.sessionId)
/** Only a prompt that may name a chat looks them up: the others don't render again when they change. */
const chats = computed(() => (chatRefs.enabled.value && /#|nexa-chat:/i.test(props.item.text) ? chatRefs.links : undefined))
/** A long prompt shows what the user wrote around the long part, and that part folded (lib/prompt-fold). */
const fold = computed(() => foldPrompt(props.item.text))
const unfolded = ref(false)
/** The search in the chat brought a match in the folded part into view: it unfolds, to be read in place. */
function onFoldScroll(event: Event): void {
  if ((event.target as HTMLElement).scrollTop > 0) unfolded.value = true
}
/** What its menu (MessageMenu) says it is. */
const subject = computed(() => (helpers.value.length ? 'Meldung der Helfer' : sender.value ? `Nachricht von „${sender.value.title}“` : `Prompt an ${providerName(props.item.provider)}`))
const canEdit = computed(() => !!props.editable && !!props.sessionId && byUser.value && !props.queued)
/** Its text as a prompt template (Einstellungen › Chat › Vorlagen). */
const canSave = computed(() => byUser.value && !props.item.parentId && !!props.item.text.trim())
/** Words to copy and quote, or something to do with it: else a prompt of pictures alone has no menu. */
const hasMenu = computed(() => !!props.item.text || canEdit.value || rewindable.value)
/** The bar beside it: at its bubble, or at its pictures when they are all it has. */
const [DefineActions, Actions] = createReusableTemplate()
/** Its pictures: above its bubble, or as its bubble. */
const [DefineImages, Images] = createReusableTemplate()
const viewing = ref<number | null>(null)
const editing = ref(false)
const draft = ref('')
const sending = ref(false)
const field = useTemplateRef<HTMLTextAreaElement>('field')

async function startEdit(): Promise<void> {
  draft.value = props.item.text
  editing.value = true
  await nextTick()
  field.value?.focus()
  field.value?.setSelectionRange(draft.value.length, draft.value.length)
}

async function submit(): Promise<void> {
  const text = draft.value.trim()
  if (!props.sessionId || sending.value || (!text && !props.item.images?.length)) return
  sending.value = true
  // The same text again asks for the answer anew. Its pictures go along.
  const sent = await attempt(async () => {
    await sessions.edit(props.sessionId!, props.item.id, { text, images: props.item.images })
    return true
  }, 'Senden fehlgeschlagen')
  sending.value = false
  if (sent) editing.value = false
}

const stopping = ref(false)

/** The message leaves the queue once the CLI takes it up, and this with it; until then it says so. */
async function sendNowClick(): Promise<void> {
  if (!props.sessionId || stopping.value) return
  stopping.value = true
  const stopped = await attempt(async () => {
    await sessions.interrupt(props.sessionId!)
    return true
  }, 'Abbrechen fehlgeschlagen')
  if (!stopped) stopping.value = false
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.isComposing) {
    // As in the composer: whoever sends with Ctrl+Enter makes a new line with Enter here too, rather than
    // sending a change that drops everything after it.
    const enterSends = settings.settings.chat.enterSends
    if ((enterSends && !event.shiftKey) || (!enterSends && (event.ctrlKey || event.metaKey))) {
      event.preventDefault()
      void submit()
    }
  } else if (event.key === 'Escape') {
    // Not on to the chat, where Escape stops the agent.
    event.preventDefault()
    event.stopPropagation()
    editing.value = false
  }
}
</script>

<template>
  <div :class="cn('flex flex-col items-end gap-1.5', queued ? 'py-1.5' : 'py-3')">
    <DefineImages>
      <button
        v-for="(image, i) in item.images"
        :key="image"
        type="button"
        class="cursor-zoom-in rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label="Bild groß ansehen"
        @click="viewing = i"
      >
        <img :src="fileImageUrl(image, imageSource)" alt="" draggable="false" class="block max-h-40 max-w-60 rounded-lg border object-cover" />
      </button>
    </DefineImages>
    <DefineActions>
      <!-- Left of the bubble, so that it takes no room under every prompt; in a narrow chat there is none, so it lies on its edge as at an answer. -->
      <div
        v-if="!queued && hasMenu"
        class="absolute -top-3 right-0 z-10 flex items-center rounded-md border bg-card px-0.5 whitespace-nowrap opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100 @4xl:top-1/2 @4xl:right-full @4xl:mr-1.5 @4xl:-translate-y-1/2 @4xl:border-transparent @4xl:bg-transparent @4xl:px-0 @4xl:shadow-none"
      >
        <MessageActions :text="item.text" label="Prompt kopieren" :bookmark="bookmark" more>
          <Button
            v-if="canEdit"
            variant="ghost"
            size="icon-xs"
            class="text-muted-foreground"
            aria-label="Prompt bearbeiten"
            v-tooltip="'Bearbeiten und neu senden'"
            @click="startEdit"
          >
            <PencilIcon />
          </Button>
          <Button
            v-if="rewindable"
            variant="ghost"
            size="icon-xs"
            class="text-muted-foreground"
            aria-label="Dateien zurückspulen"
            v-tooltip="'Dateien auf den Stand vor diesem Prompt zurückspulen'"
            @click="changes?.rewind(item.id)"
          >
            <RotateCcwIcon />
          </Button>
        </MessageActions>
      </div>
    </DefineActions>
    <button
      v-if="sender"
      type="button"
      :disabled="!sender.exists"
      class="flex max-w-[85%] items-center gap-1.5 rounded-md text-2xs text-muted-foreground outline-none enabled:hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      v-tooltip="senderTip"
      @click="openSender"
    >
      <ProviderIcon :provider="sender.provider" class="size-3 shrink-0" />
      <span class="truncate">Nachricht von „{{ sender.title }}“<template v-if="sender.device"> auf {{ sender.device.name }}</template></span>
    </button>
    <div v-if="helpers.length" class="flex max-w-[85%] flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
      <span v-tooltip="'Von Nexa an den Agent gesendet, nicht von dir.'">Meldung der Helfer</span>
      <button
        v-for="helper in helpers"
        :key="helper.sessionId"
        type="button"
        :disabled="!helper.exists"
        class="flex min-w-0 items-center gap-1 rounded-md outline-none enabled:hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        v-tooltip="helper.exists ? 'Chat des Helfers öffnen' : 'Den Chat des Helfers gibt es nicht mehr.'"
        @click="openHelper(helper.sessionId)"
      >
        <ProviderIcon :provider="helper.provider" class="size-3 shrink-0" />
        <span class="truncate">{{ helper.title }}</span>
      </button>
    </div>
    <!-- Images of different heights sit on the message, not centred in their row above it. -->
    <div v-if="item.images?.length && (item.text || editing)" :class="cn('flex max-w-[85%] flex-wrap items-end justify-end gap-2 rounded-lg', queued && 'opacity-60')">
      <Images />
    </div>
    <div v-if="editing" class="flex w-full max-w-[85%] flex-col gap-1.5 rounded-2xl rounded-br-md bg-secondary p-2 ring-1 ring-ring/40">
      <textarea
        ref="field"
        v-model="draft"
        rows="1"
        aria-label="Prompt bearbeiten"
        data-markdown
        class="field-sizing-content max-h-[50vh] min-h-9 w-full resize-none bg-transparent px-2 py-1 outline-none"
        :disabled="sending"
        @keydown="onKey"
      />
      <div class="flex items-center justify-between gap-3 pl-2">
        <span class="text-2xs text-muted-foreground">
          <template v-if="busy">Senden bricht ab, woran der Agent gerade arbeitet. </template>Was danach kam, fällt weg. Geänderte Dateien bleiben, wie
          sie sind.
        </span>
        <div class="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="sm" :disabled="sending" @click="editing = false">Abbrechen</Button>
          <Button size="sm" :disabled="sending || (!draft.trim() && !item.images?.length)" @click="submit">
            <Spinner v-if="sending" data-icon="inline-start" />
            Senden
          </Button>
        </div>
      </div>
    </div>
    <MessageMenu
      v-else-if="item.text || item.images?.length"
      :text="item.text"
      :ts="item.ts"
      :provider="item.provider"
      :subject="subject"
      copy-label="Prompt kopieren"
      :session-id="sessionId"
      :images="item.images?.length"
      :disabled="!hasMenu"
      :bookmark="bookmark"
    >
      <!-- `data-bubble`: what a jump to the prompt marks (main.css). -->
      <div
        v-if="item.text"
        data-bubble
        :class="
          cn(
            'group relative max-w-[85%] rounded-2xl rounded-br-md px-4 py-2.5',
            !byUser ? 'border border-border bg-transparent' : 'bg-secondary',
            queued && 'opacity-60',
          )
        "
      >
        <BookmarkIcon v-if="bookmark && bookmarks?.has(item.id)" class="absolute -top-1.5 right-3 size-3.5 fill-primary text-primary" role="img" aria-label="Lesezeichen" />
        <template v-if="fold && !unfolded">
          <Markdown v-if="fold.before" :text="fold.before" breaks :chats="chats" @chat="chatRefs.open" />
          <div :class="cn((fold.before || fold.after) && 'my-2 rounded-lg border bg-background/30 px-3 pt-2 pb-1')">
            <!-- Fades out by a mask: whatever the bubble's color is, and over code with a ground of its own. -->
            <div class="max-h-36 overflow-hidden mask-b-from-60%" @scroll="onFoldScroll">
              <Markdown :text="fold.long" breaks :chats="chats" @chat="chatRefs.open" />
            </div>
            <button
              type="button"
              data-find-skip
              class="ml-auto flex items-center gap-1 rounded-md px-1 py-0.5 text-3sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              aria-expanded="false"
              @click="unfolded = true"
            >
              <ChevronsUpDownIcon class="size-3.5" />
              Ganz zeigen<span v-if="fold.lines > 1" class="tabular-nums"> · {{ fold.lines }} Zeilen</span>
            </button>
          </div>
          <Markdown v-if="fold.after" :text="fold.after" breaks :chats="chats" @chat="chatRefs.open" />
        </template>
        <Markdown v-else :text="item.text" breaks :chats="chats" @chat="chatRefs.open" />
        <div v-if="fold && unfolded" class="mt-1 flex justify-end">
          <button
            type="button"
            data-find-skip
            class="flex items-center gap-1 rounded-md px-1 text-3sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            aria-expanded="true"
            @click="unfolded = false"
          >
            <ChevronsDownUpIcon class="size-3.5" />
            Einklappen
          </button>
        </div>
        <Actions />
      </div>
      <!-- Pictures alone: they are its bubble, with its bar and its menu, so it can be edited and rewound as well. -->
      <div v-else data-bubble :class="cn('group relative flex max-w-[85%] flex-wrap items-end justify-end gap-2 rounded-lg', queued && 'opacity-60')">
        <Images />
        <Actions />
      </div>
      <template v-if="canEdit || rewindable || canSave" #actions>
        <ContextMenuItem v-if="canEdit" @select="startEdit"><PencilIcon /> Bearbeiten und neu senden</ContextMenuItem>
        <ContextMenuItem v-if="canSave" @select="ui.templateRequest = { edit: null, template: { text: item.text } }"><FilePlusIcon /> Als Vorlage speichern …</ContextMenuItem>
        <template v-if="rewindable">
          <ContextMenuItem @select="changes?.show({ promptId: item.id })"><FileDiffIcon /> Änderungen dieses Prompts</ContextMenuItem>
          <ContextMenuItem @select="changes?.rewind(item.id)"><RotateCcwIcon /> Dateien zurückspulen …</ContextMenuItem>
        </template>
      </template>
    </MessageMenu>
    <div v-if="queued" class="flex items-center gap-1.5 text-2xs text-muted-foreground">
      <span
        class="flex items-center gap-1"
        v-tooltip="
          !byUser
            ? 'Gesendet, während der Agent arbeitet: Er nimmt sie bei seinem nächsten Schritt auf.'
            : 'Gesendet, während der Agent arbeitet: Er nimmt sie bei seinem nächsten Schritt auf. ↑ am Anfang des Eingabefelds holt sie zum Ändern zurück.'
        "
      >
        <ClockIcon class="size-3" />
        Wartet
      </span>
      <template v-if="sendNow && sessionId">
        <span aria-hidden="true">·</span>
        <button
          type="button"
          :disabled="stopping"
          class="rounded-sm font-medium text-foreground/80 outline-none enabled:hover:text-foreground enabled:hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-70"
          v-tooltip="
            sendNow > 1
              ? `Bricht ab, woran der Agent gerade arbeitet, und schickt alle ${sendNow} wartenden Nachrichten sofort, zusammen`
              : 'Bricht ab, woran der Agent gerade arbeitet, und schickt die Nachricht sofort'
          "
          @click="sendNowClick"
        >
          {{ stopping ? 'Wird gesendet …' : 'Jetzt senden' }}
        </button>
      </template>
    </div>
    <span v-else-if="showProvider" class="flex items-center gap-1 text-2xs text-muted-foreground">
      an <ProviderIcon :provider="item.provider" class="size-3" />
    </span>
    <ImageViewer v-if="item.images?.length" v-model:index="viewing" :images="item.images" :source="imageSource" />
  </div>
</template>
