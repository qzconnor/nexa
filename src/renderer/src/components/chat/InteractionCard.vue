<script setup lang="ts">
import { BotIcon, CheckIcon, CircleHelpIcon, ClipboardListIcon, MapIcon, PlugIcon, ShieldQuestionIcon, XIcon } from '@lucide/vue'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import type { AgentItem, InteractionItem, InteractionResponse, PermissionMode } from '@shared/chat'
import { PERMISSION_MODES, PROVIDERS, supportedMode } from '@shared/providers'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/errors'
import { cn } from '@/lib/utils'
import { useProjectPath } from '@/composables/useProjectPath'
import { answerKey, useAnswerDraftsStore } from '@/stores/answer-drafts'
import { useDevice } from '@/stores/device'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import AskForm from './AskForm.vue'
import DiffView from './DiffView.vue'
import ElicitationForm from './ElicitationForm.vue'
import InteractionStop from './InteractionStop.vue'
import Markdown from './Markdown.vue'
import QuestionForm from './QuestionForm.vue'

/**
 * A question of the agent, answered right here: a permission for a tool, questions with options,
 * a plan to approve, a form of an MCP server or of the agent itself (`ask_user`). Once answered it
 * shrinks to what was decided. Each can also stop the agent instead (InteractionStop). The newest
 * open one of the chat shown takes the keyboard when it comes: Enter gives the main answer, Esc
 * declines. A subagent's question names the agent where it shows above its thread (chatBlocks).
 * What is filled in but not sent stays with the question when the card leaves the screen, as when
 * another chat opens (stores/answer-drafts.ts), until it is answered.
 */
const props = defineProps<{ item: InteractionItem; sessionId: string }>()
const sessions = useSessionsStore()
const settings = useSettingsStore()
const ui = useUiStore()
const drafts = useAnswerDraftsStore()
const { shorten } = useProjectPath()
const busy = ref(false)
const draftKey = answerKey(useDevice(), props.sessionId, props.item.id)
/** How the agent goes on after the plan: as the CLIs do by default (`supportedMode`), Auto where there is one. */
const planModes = computed(() => (['auto', 'edits', 'ask', 'full'] as PermissionMode[]).filter((mode) => PROVIDERS[props.item.provider].permissionModes.includes(mode)))
/** Why a permission is denied („Ablehnen …“), and the changes to a plan with how to go on after it. */
const typed = drafts.draft(draftKey, 'card', () => ({
  denyText: '',
  showDeny: false,
  feedback: '',
  planMode: supportedMode(props.item.provider, 'auto') as PermissionMode,
}))

const pending = computed(() => props.item.state === 'pending')
// Answered or withdrawn (here, on another device, by the agent): what was filled in has done its job.
watch(pending, (now) => !now && drafts.drop(draftKey), { immediate: true })
const request = computed(() => props.item.request)
const card = useTemplateRef<HTMLElement>('card')
const denyField = useTemplateRef<{ $el: HTMLTextAreaElement }>('denyField')

async function answer(response: InteractionResponse): Promise<void> {
  busy.value = true
  await attempt(() => sessions.respond(props.sessionId, props.item.id, response), 'Antwort ging nicht durch')
  busy.value = false
}

/**
 * The agent that asks, when the card shows above its thread: in the main chat the question would
 * otherwise read as the main agent's. A click opens its work, where the chat it belongs to is shown.
 */
const asker = computed(() => {
  const id = props.item.parentId
  if (!id || ui.agentId === id) return null
  const agent = sessions.chats.get(props.sessionId)?.items.find((i): i is AgentItem => i.kind === 'agent' && i.id === id)
  return { id, name: agent ? agent.description || agent.agentType : 'Subagent', openable: !!agent && ui.view === 'chat' && sessions.activeId === props.sessionId }
})

function allow(): void {
  if (request.value.type !== 'permission') return
  const main = request.value.options.find((o) => o.id === 'allow') ?? request.value.options.find((o) => o.id !== 'deny')
  if (main) void answer({ type: 'permission', decision: main.id })
}

function deny(): void {
  const message = typed.showDeny ? typed.denyText.trim() : ''
  void answer({ type: 'permission', decision: 'deny', ...(message ? { message } : {}) })
}

/** „Ablehnen …“ first asks what to do instead; the field takes the keyboard, so that the answer can be typed right away. */
async function startDeny(): Promise<void> {
  typed.showDeny = true
  await nextTick()
  denyField.value?.$el.focus()
}

/**
 * Claude Code and Antigravity take no words with a yes to a plan: the changes asked for would be
 * lost without a word. Accepting asks first; „Überarbeiten lassen“ is what sends them.
 */
async function acceptPlan(): Promise<void> {
  if (typed.feedback.trim()) {
    const ok = await ui.confirm({
      title: 'Plan ohne deine Änderungswünsche annehmen?',
      description: 'Der Agent bekommt den Plan, wie er ist; was du ins Feld geschrieben hast, geht verloren. „Überarbeiten lassen“ schickt es ihm stattdessen.',
      confirmText: 'Trotzdem annehmen',
      cancelText: 'Zurück',
      warning: true,
    })
    if (!ok) return
  }
  void answer({ type: 'plan', approve: true, mode: typed.planMode })
}

function rejectPlan(): void {
  void answer({ type: 'plan', approve: false, feedback: typed.feedback.trim() || undefined })
}

/** Enter in the field of changes: an empty one would reject the plan unasked. */
function revise(): void {
  if (typed.feedback.trim()) rejectPlan()
}

/** What Enter on the card does: the main answer, where there is one to give without choosing. */
const mainAction = computed(() => {
  switch (request.value.type) {
    case 'permission':
      return allow
    case 'plan':
      return typed.feedback.trim() ? rejectPlan : acceptPlan
  }
  return null
})
/** What Esc on the card does; a question has no „no“, Esc there stops the agent as everywhere in the chat. */
const declineAction = computed(() => {
  switch (request.value.type) {
    case 'permission':
      return deny
    case 'plan':
      return rejectPlan
    case 'elicitation':
      return () => void answer({ type: 'elicitation', action: 'decline' })
    case 'form':
      return () => void answer({ type: 'form', action: 'decline' })
  }
  return null
})

/** The newest open question of the chat on screen: the one card that takes the keyboard. */
const newest = computed(() => {
  if (!pending.value || ui.view !== 'chat' || sessions.activeId !== props.sessionId) return false
  const items = sessions.chats.get(props.sessionId)?.items ?? []
  return items.findLast((i) => i.kind === 'interaction' && i.state === 'pending')?.id === props.item.id
})

const FIELDS = 'input:not([type="hidden"]), textarea, [role="combobox"], [role="switch"], [role="checkbox"]'

/**
 * Takes the keyboard when it comes, unless the user types somewhere (the composer, a field), a menu or
 * dialog has it, or the card is out of sight (scrolled up): Enter there would answer a question not
 * seen. A permission and a plan take it on the card itself rather than on a button, so that Space
 * still scrolls instead of allowing; questions and forms on their first option or field.
 */
function takeFocus(): void {
  // After the chat has followed its end to the card (a frame for the layout, one for its scroll).
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const el = card.value
      if (!newest.value || !el || busy.value) return
      if (document.querySelector('[role="menu"], [role="dialog"], [role="listbox"]')) return
      const active = document.activeElement as HTMLElement | null
      if (active && active !== document.body && (active.isContentEditable || active.closest('input, textarea, select'))) return
      const box = el.getBoundingClientRect()
      if (box.bottom <= 0 || box.top >= window.innerHeight) return
      const type = request.value.type
      const first = type === 'question' ? el.querySelector<HTMLElement>('fieldset button') : type === 'form' || type === 'elicitation' ? el.querySelector<HTMLElement>(FIELDS) : null
      const target = first ?? el
      target.focus({ preventScroll: true })
    }),
  )
}
onMounted(takeFocus)
// The one before answered (its buttons gone, the focus with them): the next open one takes it on.
watch(newest, (now) => now && takeFocus())

/** Whether the card itself has the keyboard: then it says what Enter and Esc do. */
const focused = ref(false)
const keyHint = computed(() => {
  switch (request.value.type) {
    case 'permission':
      return { enter: 'erlaubt', esc: 'lehnt ab' }
    case 'plan':
      return { enter: typed.feedback.trim() ? 'lässt überarbeiten' : 'nimmt an', esc: 'lehnt ab' }
    case 'elicitation':
    case 'form':
      return { enter: null, esc: 'lehnt ab' }
  }
  return null
})

/** Enter as in the composer: by itself or with Ctrl, as the user sends there; Shift+Enter a new line. */
function sends(event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' || event.isComposing) return false
  const enterSends = settings.settings.chat.enterSends
  return (enterSends && !event.shiftKey) || (!enterSends && (event.ctrlKey || event.metaKey))
}

/** On the card itself only, where it says so (`keyHint`): its buttons and fields keep their own keys. */
function onCardKey(event: KeyboardEvent): void {
  if (!pending.value || busy.value || event.isComposing || event.target !== event.currentTarget) return
  if (event.key === 'Enter' && mainAction.value) {
    event.preventDefault()
    mainAction.value()
  } else if (event.key === 'Escape' && declineAction.value) {
    // Taken: the same press doesn't also stop the agent or leave the agent's work (ChatView).
    event.preventDefault()
    declineAction.value()
  }
}

/** In the field of „Ablehnen …“ and the plan's: Enter sends what was typed, Esc goes back to the card. */
function onFieldKey(event: KeyboardEvent, send: () => void): void {
  if (sends(event)) {
    event.preventDefault()
    send()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    card.value?.focus({ preventScroll: true })
  }
}

const summary = computed(() => {
  const r = props.item.response
  if (props.item.state === 'cancelled') return 'Nicht mehr beantwortet'
  if (!r) return ''
  switch (r.type) {
    case 'permission':
      return r.decision === 'deny' ? `Abgelehnt${r.message ? `: ${r.message}` : ''}` : r.decision === 'allow-session' ? 'Für diesen Chat erlaubt' : 'Erlaubt'
    case 'question':
      return 'Beantwortet'
    case 'plan':
      return r.approve ? `Plan angenommen${r.mode ? ` · ${PERMISSION_MODES[r.mode].label}` : ''}` : 'Plan abgelehnt'
    case 'elicitation':
      return r.action === 'accept' ? 'Gesendet' : 'Abgelehnt'
    case 'form':
      return r.action === 'submit' ? 'Gesendet' : 'Abgelehnt'
  }
  return ''
})

/** What was filled into a form, field by field. */
const formAnswers = computed(() => {
  const r = props.item.response
  if (request.value.type !== 'form' || r?.type !== 'form' || r.action !== 'submit') return []
  return request.value.fields.map((field) => {
    const value = r.values?.[field.key]
    // A checklist of a hundred files reads better as a count than as all of them in a row.
    const many = Array.isArray(value) && (field.checklist || value.length > 12)
    const list = Array.isArray(value) ? (many ? `${value.length} von ${field.options?.length ?? value.length} abgehakt` : value.join(', ')) : ''
    const text = Array.isArray(value) ? list : typeof value === 'boolean' ? (value ? 'Ja' : 'Nein') : String(value ?? '')
    return { key: field.key, label: field.label, text }
  })
})

/**
 * The answered questions one below the other, each with its answer in full: free answers run long,
 * and in one line after the heading they got cut off.
 */
const answered = computed(() => {
  const r = props.item.response
  if (request.value.type !== 'question' || r?.type !== 'question') return []
  return request.value.questions.map((q) => ({ q, answer: q.secret ? '••••' : (r.answers[q.id] ?? []).join(', ') }))
})
/** A column for the questions' labels, when one has a label. */
const withHeaders = computed(() => answered.value.some(({ q }) => !!q.header))

const icon = computed(
  () => ({ permission: ShieldQuestionIcon, question: CircleHelpIcon, plan: MapIcon, elicitation: PlugIcon, form: ClipboardListIcon })[request.value.type],
)
const heading = computed(() => {
  const r = request.value
  switch (r.type) {
    case 'permission':
      return r.title
    case 'question':
      return r.questions.length === 1 ? 'Rückfrage' : `${r.questions.length} Rückfragen`
    case 'plan':
      return 'Plan zur Freigabe'
    case 'elicitation':
      return `Anfrage von ${r.server}`
    case 'form':
      return r.title
  }
  return ''
})
</script>

<template>
  <div
    ref="card"
    :tabindex="pending ? -1 : undefined"
    :role="pending ? 'group' : undefined"
    :aria-label="pending ? heading : undefined"
    :class="
      cn(
        'my-2 rounded-xl border outline-none',
        pending ? 'border-primary/50 bg-card shadow-lg shadow-primary/5 focus:ring-3 focus:ring-ring/50' : 'bg-card/40',
      )
    "
    @keydown="onCardKey"
    @focus="focused = true"
    @blur="focused = false"
  >
    <div :class="cn('flex items-center gap-2 px-4', pending ? 'pt-3 pb-2' : 'py-2')">
      <component :is="icon" :class="cn('size-4 shrink-0', pending ? 'text-primary' : 'text-muted-foreground')" />
      <span :class="cn('min-w-0 truncate text-[0.88rem] font-medium', !pending && 'text-muted-foreground')">{{ heading }}</span>
      <button
        v-if="asker?.openable"
        type="button"
        class="flex min-w-0 shrink items-center gap-1 rounded-sm text-[0.78rem] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        v-tooltip="'Fragt ein Subagent: seine Arbeit zeigen'"
        @click="ui.agentId = asker.id"
      >
        <BotIcon class="size-3.5 shrink-0" />
        <span class="truncate">{{ asker.name }}</span>
      </button>
      <span v-else-if="asker" class="flex min-w-0 shrink items-center gap-1 text-[0.78rem] text-muted-foreground" v-tooltip="'Fragt ein Subagent'">
        <BotIcon class="size-3.5 shrink-0" />
        <span class="truncate">{{ asker.name }}</span>
      </span>
      <span v-if="pending && focused && keyHint" class="ml-auto flex shrink-0 items-center gap-1 text-[0.72rem] text-muted-foreground">
        <template v-if="keyHint.enter"><Kbd>Enter</Kbd> {{ keyHint.enter }} · </template><Kbd>Esc</Kbd> {{ keyHint.esc }}
      </span>
      <span v-if="!pending" class="ml-auto flex min-w-0 items-center gap-1.5 text-[0.8rem] text-muted-foreground">
        <CheckIcon v-if="item.state === 'answered'" class="size-3.5 shrink-0" />
        <XIcon v-else class="size-3.5 shrink-0" />
        <span class="truncate">{{ summary }}</span>
      </span>
    </div>
    <!--
      One grid for all: the labels in the first column, as wide as the widest, each question and its
      answer below it in the second, so the answers line up under the questions.
    -->
    <ol
      v-if="answered.length"
      :class="cn('grid gap-y-2.5 px-4 pt-0.5 pb-3', withHeaders ? 'grid-cols-[max-content_minmax(0,1fr)] gap-x-2' : 'grid-cols-[minmax(0,1fr)]')"
    >
      <li v-for="{ q, answer } in answered" :key="q.id" class="col-span-full grid grid-cols-subgrid items-baseline gap-y-0.5">
        <span v-if="withHeaders" class="justify-self-start">
          <span v-if="q.header" class="rounded bg-muted px-1.5 py-px text-[0.68rem] font-medium text-muted-foreground">{{ q.header }}</span>
        </span>
        <p class="line-clamp-2 text-[0.78rem] text-muted-foreground" :title="q.question">{{ q.question }}</p>
        <p :class="cn('selectable text-[0.85rem] break-words whitespace-pre-wrap', withHeaders && 'col-start-2')">{{ answer || '–' }}</p>
      </li>
    </ol>

    <dl v-if="formAnswers.length" class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 px-4 pt-0.5 pb-3 text-[0.82rem]">
      <template v-for="answer in formAnswers" :key="answer.key">
        <dt class="text-muted-foreground">{{ answer.label }}</dt>
        <dd class="selectable break-words whitespace-pre-wrap">{{ answer.text || '–' }}</dd>
      </template>
    </dl>

    <div v-if="pending" class="flex flex-col gap-3 px-4 pb-4">
      <!-- Permission for a tool -->
      <template v-if="request.type === 'permission'">
        <p v-if="request.description" class="text-[0.85rem] text-muted-foreground">{{ shorten(request.description) }}</p>
        <pre
          v-if="request.detail && !request.changes?.length"
          class="selectable max-h-48 overflow-auto rounded-md border bg-(--code-bg) px-3 py-2 font-mono text-[0.8rem] whitespace-pre-wrap text-(--code-fg)"
          >{{ shorten(request.detail) }}</pre
        >
        <DiffView v-for="change in request.changes ?? []" :key="change.path" :change="change" max-height="18rem" />
        <p v-if="request.reason" class="text-[0.8rem] text-muted-foreground">{{ request.reason }}</p>
        <div v-if="typed.showDeny" class="flex flex-col gap-2">
          <Textarea
            ref="denyField"
            v-model="typed.denyText"
            placeholder="Was soll der Agent stattdessen tun? (optional)"
            class="min-h-16 text-sm"
            @keydown="onFieldKey($event, deny)"
          />
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <template v-for="option in request.options" :key="option.id">
            <Button
              v-if="option.id !== 'deny'"
              :variant="option.id === 'allow' ? 'default' : 'outline'"
              size="sm"
              :disabled="busy"
              @click="answer({ type: 'permission', decision: option.id })"
            >
              {{ option.label }}
            </Button>
          </template>
          <Button
            variant="ghost"
            size="sm"
            class="text-destructive"
            :disabled="busy"
            @click="typed.showDeny ? deny() : startDeny()"
          >
            {{ typed.showDeny ? 'Ablehnen' : 'Ablehnen …' }}
          </Button>
          <InteractionStop :session-id="sessionId" :disabled="busy" />
        </div>
      </template>

      <!-- Questions with options -->
      <QuestionForm
        v-else-if="request.type === 'question'"
        :questions="request.questions"
        :draft-key="draftKey"
        :busy="busy"
        @submit="(answers) => answer({ type: 'question', answers })"
      >
        <template #actions><InteractionStop :session-id="sessionId" :disabled="busy" /></template>
      </QuestionForm>

      <!-- A plan to approve -->
      <template v-else-if="request.type === 'plan'">
        <div class="max-h-[50vh] overflow-auto rounded-lg border bg-background/40 px-4 py-3 text-[0.9rem]">
          <Markdown :text="request.plan" />
        </div>
        <Textarea v-model="typed.feedback" placeholder="Änderungswünsche am Plan (zum Überarbeiten)" class="min-h-14 text-sm" @keydown="onFieldKey($event, revise)" />
        <!-- With changes typed, sending them is what the card leads to; accepting asks first (acceptPlan). -->
        <div class="flex flex-wrap items-center gap-2">
          <Button :variant="typed.feedback.trim() ? 'outline' : 'default'" size="sm" :disabled="busy" @click="acceptPlan">Plan annehmen</Button>
          <Select v-model="typed.planMode">
            <SelectTrigger size="sm" class="bg-background/60 text-[0.8rem]" aria-label="Danach arbeiten mit"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="mode in planModes" :key="mode" :value="mode">
                danach: {{ PERMISSION_MODES[mode].label }}
              </SelectItem>
            </SelectContent>
          </Select>
          <Button :variant="typed.feedback.trim() ? 'default' : 'outline'" size="sm" :disabled="busy" @click="rejectPlan">
            {{ typed.feedback.trim() ? 'Überarbeiten lassen' : 'Ablehnen' }}
          </Button>
          <InteractionStop :session-id="sessionId" :disabled="busy" />
        </div>
      </template>

      <!-- A form or link of an MCP server -->
      <ElicitationForm
        v-else-if="request.type === 'elicitation'"
        :request="request"
        :draft-key="draftKey"
        :busy="busy"
        @answer="(action, content) => answer({ type: 'elicitation', action, content })"
      >
        <template #actions><InteractionStop :session-id="sessionId" :disabled="busy" /></template>
      </ElicitationForm>

      <!-- A form of the agent -->
      <AskForm
        v-else-if="request.type === 'form'"
        :request="request"
        :draft-key="draftKey"
        :busy="busy"
        @submit="(values) => answer({ type: 'form', action: 'submit', values })"
        @decline="answer({ type: 'form', action: 'decline' })"
      >
        <template #actions><InteractionStop :session-id="sessionId" :disabled="busy" /></template>
      </AskForm>
    </div>
  </div>
</template>
