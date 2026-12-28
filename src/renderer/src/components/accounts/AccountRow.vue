<script setup lang="ts">
import { CopyIcon, EllipsisIcon, FolderOpenIcon, GripVerticalIcon, KeyRoundIcon, LogInIcon, LogOutIcon, MergeIcon, PencilIcon, StarIcon, Trash2Icon } from '@lucide/vue'
import { computed } from 'vue'
import { accountKindLabel, canLogin, duplicateOf, identityLabel, isSystemAccountId, planLabel, usesSecret, type Account } from '@shared/accounts'
import { PROVIDERS } from '@shared/providers'
import UsageResetLine from '@/components/common/UsageResetLine.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { useClock } from '@/composables/useClock'
import { attempt } from '@/lib/errors'
import { clampPercent, shortWindowLabel, usageFillClass, usageLevel, usageTextClass } from '@/lib/usage'
import { cn } from '@/lib/utils'
import { useAccountsStore } from '@/stores/accounts'
import { useProvidersStore } from '@/stores/providers'
import { useUiStore } from '@/stores/ui'
import AccountAuthStatus from './AccountAuthStatus.vue'
import AccountDot from './AccountDot.vue'

/**
 * One account in the settings: who is signed in, its limits, what can be done with it. `sortable`:
 * a handle to drag it to another place (or move it with the arrow keys), see AccountList.
 */
const props = defineProps<{ account: Account; sortable?: boolean }>()
const emit = defineEmits<{ remove: []; dragStart: [event: DragEvent]; dragEnd: []; step: [by: -1 | 1] }>()

function onHandleKey(event: KeyboardEvent): void {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  event.preventDefault()
  emit('step', event.key === 'ArrowUp' ? -1 : 1)
}

const accounts = useAccountsStore()
const providers = useProvidersStore()
const ui = useUiStore()
const now = useClock(30_000)

const plan = computed(() => planLabel(props.account.identity.subscriptionType))
const who = computed(() => identityLabel(props.account.identity) ?? accountKindLabel(props.account.kind, props.account.provider))
const isDefault = computed(() => accounts.defaultId(props.account.provider) === props.account.id)
const login = computed(() => accounts.logins.get(props.account.id))
const loggingIn = computed(() => login.value?.status === 'starting' || login.value?.status === 'waiting')
const usage = computed(() => providers.usageOf(props.account.id))
const windows = computed(() => (usage.value?.windows ?? []).slice(0, 2))
/** What the account needs before it can run. */
const needsLogin = computed(() => canLogin(props.account.kind) && (props.account.authState === 'missing' || props.account.authState === 'dead'))
const needsSecret = computed(() => usesSecret(props.account.kind) && props.account.authState === 'missing')

const startLogin = () => void attempt(() => accounts.login(props.account.id), 'Anmeldung ließ sich nicht starten')

/** Nexa can sign the login out (Antigravity CLI): there is one to sign out of. */
const canLogout = computed(() => !!PROVIDERS[props.account.provider].signOut && canLogin(props.account.kind) && props.account.authState !== 'missing')

async function logout(): Promise<void> {
  const cli = PROVIDERS[props.account.provider].name
  const ok = await ui.confirm({
    title: `„${props.account.name}“ abmelden?`,
    description:
      props.account.kind === 'system'
        ? `${cli} vergisst den Google-Login im Schlüsselbund des Systems. Er gilt auch für ${cli} im Terminal: Dort bist du danach ebenfalls abgemeldet.`
        : `${cli} löscht den Login dieses Accounts aus seinem Ordner. Chats mit dem Account brauchen danach eine neue Anmeldung.`,
    confirmText: 'Abmelden',
    destructive: true,
  })
  if (ok) await attempt(() => window.api.accounts.logout(props.account.id), 'Abmelden fehlgeschlagen')
}
const edit = () => (accounts.formRequest = { account: props.account, provider: props.account.provider })
const makeDefault = () => void attempt(() => accounts.setDefault(props.account))
const openFolder = () => void attempt(() => window.api.app.openPath(props.account.configDir), 'Ordner ließ sich nicht öffnen')

/** An older account with the same login (e.g. one taken over from the Claude Manager twice): this one can go into it. */
const twin = computed(() => duplicateOf(accounts.accounts, props.account))
/** The other one as the texts name it: two accounts taken over twice usually have the same name. */
const twinLabel = computed(() => (twin.value ? (twin.value.name === props.account.name ? `dem anderen „${twin.value.name}“` : `„${twin.value.name}“`) : ''))

async function mergeIntoTwin(): Promise<void> {
  const into = twin.value
  if (!into) return
  const same = into.name === props.account.name
  const ok = await ui.confirm({
    title: same ? `Die beiden „${into.name}“ zusammenführen?` : `„${props.account.name}“ mit „${into.name}“ zusammenführen?`,
    description:
      `Beide sind mit demselben Login angemeldet. Dieser Account (Ordner ${props.account.configDir}) verschwindet aus Nexa, ` +
      `seine Chats laufen mit ${same ? 'dem anderen' : `„${into.name}“`} weiter (Ordner ${into.configDir}). ` +
      'Der Ordner dieses Accounts bleibt auf der Platte.',
    confirmText: 'Zusammenführen',
  })
  if (ok) await attempt(() => accounts.merge(props.account.id, into.id), 'Zusammenführen fehlgeschlagen')
}
</script>

<template>
  <div data-account-row class="group/account flex flex-col gap-2.5 rounded-lg border bg-background/40 p-3">
    <div class="flex items-start gap-3">
      <span class="relative mt-1.5 flex size-2.5 shrink-0 items-center justify-center">
        <AccountDot :color="account.color" :class="cn('size-2.5', sortable && 'group-hover/account:opacity-0 group-focus-within/account:opacity-0')" />
        <!-- Over the dot, which it takes the place of while the pointer is on the card. -->
        <button
          v-if="sortable"
          type="button"
          draggable="true"
          class="absolute -inset-1.5 flex cursor-grab items-center justify-center rounded text-muted-foreground opacity-0 group-focus-within/account:opacity-100 group-hover/account:opacity-100 active:cursor-grabbing"
          :aria-label="`${account.name} verschieben (Pfeiltasten)`"
          v-tooltip="'Ziehen zum Sortieren'"
          @dragstart="emit('dragStart', $event)"
          @dragend="emit('dragEnd')"
          @keydown="onHandleKey"
        >
          <GripVerticalIcon class="size-3.5" />
        </button>
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <div class="flex min-w-0 items-center gap-1.5">
          <span class="truncate text-sm font-medium">{{ account.name }}</span>
          <Badge v-if="plan" variant="secondary">{{ plan }}</Badge>
          <Badge v-if="isDefault" v-tooltip="`Neue Chats mit ${PROVIDERS[account.provider].name} starten mit diesem Account`" variant="outline">
            Vorgabe
          </Badge>
        </div>
        <span class="truncate text-xs text-muted-foreground" v-tooltip="account.configDir">{{ who }}</span>
        <AccountAuthStatus :account="account" class="mt-0.5" />
        <div v-if="twin" class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span class="flex items-center gap-1.5"><CopyIcon class="size-3.5" /> Gleicher Login wie {{ twin.name === account.name ? 'der andere' : '' }} „{{ twin.name }}“</span>
          <Button size="xs" variant="outline" @click="mergeIntoTwin"><MergeIcon data-icon="inline-start" /> Zusammenführen</Button>
        </div>
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <Button v-if="needsLogin" size="sm" variant="outline" :disabled="loggingIn" @click="startLogin">
          <LogInIcon data-icon="inline-start" />
          Anmelden
        </Button>
        <Button v-else-if="needsSecret" size="sm" variant="outline" @click="edit">
          <KeyRoundIcon data-icon="inline-start" />
          Secret eintragen
        </Button>
        <Button v-else-if="!isDefault" size="sm" variant="ghost" @click="makeDefault">Als Vorgabe</Button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="icon-sm" aria-label="Account-Aktionen" v-tooltip="'Account-Aktionen'"><EllipsisIcon /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-56">
            <DropdownMenuItem :disabled="isDefault" @select="makeDefault"><StarIcon /> Als Vorgabe verwenden</DropdownMenuItem>
            <DropdownMenuItem @select="edit"><PencilIcon /> Bearbeiten</DropdownMenuItem>
            <DropdownMenuItem v-if="canLogin(account.kind)" :disabled="loggingIn" @select="startLogin"><LogInIcon /> Neu anmelden</DropdownMenuItem>
            <DropdownMenuItem v-if="canLogout" :disabled="loggingIn" @select="logout"><LogOutIcon /> Abmelden</DropdownMenuItem>
            <DropdownMenuItem @select="openFolder"><FolderOpenIcon /> Konfigurationsordner öffnen</DropdownMenuItem>
            <DropdownMenuItem v-if="twin" @select="mergeIntoTwin"><MergeIcon /> Mit {{ twinLabel }} zusammenführen</DropdownMenuItem>
            <template v-if="!isSystemAccountId(account.id)">
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" @select="emit('remove')"><Trash2Icon /> Entfernen</DropdownMenuItem>
            </template>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>

    <div v-if="windows.length" class="grid grid-cols-2 gap-4 pl-5.5">
      <div v-for="w in windows" :key="w.key" class="flex min-w-0 flex-col gap-1">
        <div class="flex items-baseline justify-between gap-2 text-xs">
          <span class="text-muted-foreground">{{ shortWindowLabel(w.label, w.windowMinutes) }}</span>
          <span :class="cn('tabular-nums', usageTextClass[usageLevel(w.usedPercent)])">{{ clampPercent(w.usedPercent) }} %</span>
        </div>
        <Progress :model-value="clampPercent(w.usedPercent)" :class="cn('h-1', usageFillClass[usageLevel(w.usedPercent)])" />
        <UsageResetLine :window="w" :now="now" class="text-2xs" />
      </div>
    </div>
    <p v-else-if="usage?.message" class="pl-5.5 text-xs text-muted-foreground">{{ usage.message }}</p>
  </div>
</template>
