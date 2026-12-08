<script setup lang="ts">
import { GaugeIcon, HourglassIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import { availability, switchable, type Availability } from '@shared/account-choice'
import { sameLogin, type Account } from '@shared/accounts'
import type { ChatItem, ProviderId, SessionRuntime } from '@shared/chat'
import { DEFAULT_CONTINUE_PROMPT } from '@shared/defaults'
import AccountDot from '@/components/accounts/AccountDot.vue'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useClock } from '@/composables/useClock'
import { attempt } from '@/lib/errors'
import { formatAhead, formatReset } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAccountsStore } from '@/stores/accounts'
import { useDevice } from '@/stores/device'
import { useProvidersStore } from '@/stores/providers'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

/**
 * Above the composer of a chat that stopped at its account's limit: when the limit resets and
 * „Am Reset fortsetzen“, and the other accounts of its CLI to go on with right away („Weiter mit …“:
 * switch and the continue prompt). While the chat waits to go on by itself (the user asked, or the
 * automatic account switch found no free account), when and with which account, and „Nicht fortsetzen“.
 * Without any of these ways on, „Accounts verwalten …“.
 */
const props = defineProps<{
  sessionId: string
  provider: ProviderId
  /** The chat's account. */
  accountId: string
  runtime: SessionRuntime
  items: readonly ChatItem[]
  busy: boolean
}>()

const accounts = useAccountsStore()
const providers = useProvidersStore()
const sessions = useSessionsStore()
const settings = useSettingsStore()
const ui = useUiStore()
const device = useDevice()
const now = useClock(15_000)
const changing = ref(false)
/** The account „Weiter mit …“ switches to right now. */
const switching = ref<string | null>(null)

/** The chat's last turn stopped at the limit, and nothing came after it. */
const atLimit = computed(() => {
  if (props.busy) return false
  const last = props.items.findLast((i) => i.kind === 'user' || i.kind === 'turn')
  return last?.kind === 'turn' && !!last.limit && last.provider === props.provider
})
const resume = computed(() => props.runtime.resume)
const name = (id: string | null | undefined) => accounts.get(id)?.name ?? 'Account'
const own = computed(() => accounts.get(props.accountId))

/** When the chat's account is free again, as its limits tell; null when they don't. */
const reset = computed(() => {
  const account = own.value
  if (!account) return null
  const free = availability(account, { accounts: accounts.accounts, usage: providers.usage, blocked: [], now: now.value })
  return free && free.at > now.value ? free : null
})

/** A plan has a reset to wait for; an API key's budget doesn't come back by itself. */
const canWait = computed(() => !own.value || switchable(own.value))

interface Choice {
  account: Account
  apiKey: boolean
  /** At its own limit, until then. */
  full: Availability | null
}

/**
 * The other accounts of the chat's CLI it can go on with, in the user's order: free plans first, then
 * API keys (they bill every token, so only by hand), then those at their limit too. Signed-out ones
 * and the chat's own login in another folder are left out.
 */
const choices = computed<Choice[]>(() => {
  const current = own.value
  const ctx = { accounts: accounts.accounts, usage: providers.usage, blocked: [], now: now.value }
  const rank = (c: Choice) => (c.full ? 2 : c.apiKey ? 1 : 0)
  return accounts
    .ofProvider(props.provider)
    .filter((a) => a.id !== props.accountId && !(current && sameLogin(current, a)))
    .filter((a) => a.kind === 'system' || (a.authState !== 'missing' && a.authState !== 'dead'))
    .map((account) => {
      const free = availability(account, ctx)
      return { account, apiKey: account.kind === 'apiKey', full: free && free.at > now.value ? free : null }
    })
    .sort((a, b) => rank(a) - rank(b))
})

/**
 * Nothing here goes on: the account doesn't wait for a reset (an API key) and no other is free to
 * take over, or the chat waits for an account and none is signed in. The accounts are the way on;
 * another device's are in its own settings.
 */
const manage = computed(() => {
  if (device) return false
  if (resume.value) return resume.value.at === null
  return atLimit.value && !canWait.value && !choices.value.length
})

const prompt = computed(() => settings.settings.chat.continuePrompt.trim() || DEFAULT_CONTINUE_PROMPT)

const title = computed(() => {
  const waiting = resume.value
  if (!waiting) return `Limit von „${name(props.accountId)}“ erreicht`
  if (waiting.at === null) return 'Wartet auf einen freien Account'
  if (waiting.accountId && waiting.accountId !== props.accountId) return `Geht mit „${name(waiting.accountId)}“ weiter`
  return 'Geht am Reset weiter'
})

const detail = computed(() => {
  const waiting = resume.value
  if (waiting) {
    if (waiting.at === null) return 'Kein Account dieser CLI ist angemeldet.'
    return `${waiting.estimated ? 'Etwa ' : ''}${formatReset(waiting.at, now.value)} mit „${prompt.value}“`
  }
  return reset.value ? `Reset ${reset.value.estimated ? 'etwa ' : ''}${formatReset(reset.value.at, now.value)}` : null
})

function hint(choice: Choice): string {
  if (choice.full) return `Auch am Limit, Reset ${choice.full.estimated ? 'etwa ' : ''}${formatReset(choice.full.at, now.value)}`
  const go = `Wechselt zu „${choice.account.name}“ und schreibt „${prompt.value}“`
  return choice.apiKey ? `${go}. Ein API-Key kostet je Token.` : go
}

async function toggle(on: boolean): Promise<void> {
  changing.value = true
  await attempt(() => sessions.resumeAtReset(props.sessionId, on), on ? 'Fortsetzen fehlgeschlagen' : 'Abbrechen fehlgeschlagen')
  changing.value = false
}

async function continueWith(accountId: string): Promise<void> {
  switching.value = accountId
  await attempt(() => sessions.continueWith(props.sessionId, accountId), 'Weitermachen fehlgeschlagen')
  switching.value = null
}
</script>

<template>
  <div v-if="resume || atLimit" class="frost-backing pointer-events-auto mb-2 rounded-xl" role="status">
    <div
      :class="
        cn('rounded-xl border px-3 py-1.5 text-[0.8rem] leading-snug', resume ? 'border-primary/30 bg-primary/10' : 'border-warning/30 bg-warning/10')
      "
    >
      <div class="flex items-center gap-2">
        <HourglassIcon v-if="resume" class="size-3.5 shrink-0 text-primary" />
        <GaugeIcon v-else class="size-3.5 shrink-0 text-warning" />
        <p class="min-w-0 flex-1">
          <span class="font-medium">{{ title }}</span>
          <span v-if="detail" class="text-muted-foreground tabular-nums"> · {{ detail }}</span>
        </p>
        <Button v-if="resume" variant="ghost" size="xs" :disabled="changing" @click="toggle(false)">
          <Spinner v-if="changing" data-icon="inline-start" />
          Nicht fortsetzen
        </Button>
        <Button
          v-else-if="canWait"
          variant="outline"
          size="xs"
          :disabled="changing || !!switching"
          v-tooltip="`Geht nach dem Reset von selbst mit „${prompt}“ weiter`"
          @click="toggle(true)"
        >
          <Spinner v-if="changing" data-icon="inline-start" />
          Am Reset fortsetzen
        </Button>
        <Button v-if="manage" variant="outline" size="xs" v-tooltip="'Einen Account anmelden oder hinzufügen'" @click="ui.openSettings('accounts')">
          Accounts verwalten …
        </Button>
      </div>
      <div v-if="atLimit && choices.length" class="mt-1.5 mb-0.5 flex flex-wrap items-center gap-1.5 pl-5.5">
        <span class="text-muted-foreground">Weiter mit</span>
        <!-- A disabled button takes no hover: the tooltip sits on its wrapper. -->
        <span v-for="choice in choices" :key="choice.account.id" v-tooltip="hint(choice)" class="inline-flex">
          <Button variant="outline" size="xs" :disabled="!!switching || changing || !!choice.full" @click="continueWith(choice.account.id)">
            <Spinner v-if="switching === choice.account.id" data-icon="inline-start" />
            <AccountDot v-else :color="choice.account.color" />
            {{ choice.account.name }}
            <span v-if="choice.full" class="text-muted-foreground tabular-nums">· frei {{ formatAhead(choice.full.at, now) }}</span>
            <span v-else-if="choice.apiKey" class="text-muted-foreground">· API-Key</span>
          </Button>
        </span>
      </div>
    </div>
  </div>
</template>
