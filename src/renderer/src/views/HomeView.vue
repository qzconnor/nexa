<script setup lang="ts">
import { FolderIcon, MonitorIcon, TriangleAlertIcon } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import type { PermissionMode, ProviderId } from '@shared/chat'
import { PROVIDERS, supportedMode } from '@shared/providers'
import type { AppSettings, DeepPartial } from '@shared/types'
import { wslLocation, type WslDistroInfo } from '@shared/wsl'
import AppLogo from '@/components/common/AppLogo.vue'
import Composer from '@/components/chat/Composer.vue'
import EnvironmentPicker from '@/components/common/EnvironmentPicker.vue'
import ProjectPicker from '@/components/common/ProjectPicker.vue'
import TeamModeToggle from '@/components/team/TeamModeToggle.vue'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/errors'
import { useShortcutKeys } from '@/lib/shortcut-keys'
import { cn } from '@/lib/utils'
import { andList, formatAge } from '@/lib/format'
import { recentProjects } from '@/lib/recent-projects'
import { useClock } from '@/composables/useClock'
import { provideProjectPath } from '@/composables/useProjectPath'
import { useAccountsStore } from '@/stores/accounts'
import { useComposerStore } from '@/stores/composer'
import { useDevice, useDeviceApi } from '@/stores/device'
import { useDevicesStore } from '@/stores/devices'
import { useProjectsStore } from '@/stores/projects'
import { useProvidersStore } from '@/stores/providers'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

/**
 * The start: the project to work in and the first prompt of a new chat. Which CLIs are there and in
 * use is the setup's and the settings' matter.
 */
const providers = useProvidersStore()
const accounts = useAccountsStore()
const projects = useProjectsStore()
const sessions = useSessionsStore()
const settings = useSettingsStore()
const ui = useUiStore()
const composer = useComposerStore()
/** The start page of another device (Remote Control): its projects, CLIs and defaults; the chat runs there. */
const device = useDevice()
const api = useDeviceApi()
const devices = useDevicesStore()
const deviceName = computed(() => (device ? (devices.devices.find((d) => d.id === device)?.name ?? 'dem anderen Gerät') : null))
const canStart = computed(() => devices.can(device, 'prompt'))

const provider = ref<ProviderId>(settings.settings.defaults.provider)
const model = ref(settings.settings[provider.value].model)
const effort = ref(settings.settings[provider.value].effort)
const mode = ref<PermissionMode>(supportedMode(provider.value, settings.settings.defaults.permissionMode))
const account = ref(accounts.defaultId(provider.value))
/** Claude's Ultracode for the chat to start; missing: as the CLI's settings say. */
const ultracode = ref<boolean | undefined>(undefined)
/** „Team“ or „Allein“ for the chat to start; offered while helpers are on (`tools.teams`). */
const team = ref(false)
const teamsOn = computed(() => settings.settings.tools.teams && settings.settings.tools.chatTools)
const starting = ref(false)

// The default CLI isn't usable but another one is: take that one (without making it the default).
watch(
  () => providers.available,
  (available) => {
    if (available.length && !available.includes(provider.value)) provider.value = available[0]
  },
  { immediate: true },
)
// The default changed elsewhere (a CLI switched off in the settings moves it).
watch(
  () => settings.settings.defaults.provider,
  (id) => (provider.value = id),
)
// Follow the defaults of the chosen CLI, also when the settings dialog changes them.
watch(
  () => settings.settings[provider.value].model,
  (value) => (model.value = value),
)
watch(
  () => settings.settings[provider.value].effort,
  (value) => (effort.value = value),
)
watch(
  () => accounts.defaultId(provider.value),
  (id) => (account.value = id),
)
watch(
  () => [provider.value, settings.settings.defaults.permissionMode] as const,
  ([id, value]) => (mode.value = supportedMode(id, value)),
)

/*
 * What the start page picks becomes the default for new chats: it is what the next chat should start
 * with, and it stays after a restart. Chats keep their own choice in their session.
 */
// On another device they stay on this one where they aren't shared or allowed (`useKeptHereStore`).
function saveDefault(patch: DeepPartial<AppSettings>): void {
  void attempt(() => settings.update(patch), 'Vorgabe ließ sich nicht speichern')
}

function pickProvider(id: ProviderId): void {
  provider.value = id
  saveDefault({ defaults: { provider: id } })
}

function pickModel(value: string): void {
  model.value = value
  const patch: DeepPartial<AppSettings> = {}
  patch[provider.value] = { model: value }
  saveDefault(patch)
}

function pickEffort(value: string): void {
  effort.value = value
  const patch: DeepPartial<AppSettings> = {}
  patch[provider.value] = { effort: value }
  saveDefault(patch)
}

function pickMode(value: PermissionMode): void {
  mode.value = value
  saveDefault({ defaults: { permissionMode: value } })
}

function pickAccount(id: string): void {
  account.value = id
  const chosen = accounts.get(id)
  if (chosen) void attempt(() => accounts.setDefault(chosen), 'Vorgabe ließ sich nicht speichern')
}

/*
 * Where the chat runs: this computer or a WSL distribution (`EnvironmentPicker`), offered only when
 * there are distributions and on this device's own start page. It follows the project picked.
 */
const distros = ref<WslDistroInfo[]>([])
// Asking starts a program in main: not while the window is still coming up.
if (!device) requestIdleCallback(() => void window.api.app.wslDistros().then((list) => (distros.value = list), () => undefined), { timeout: 1000 })
const environments = computed(() => !device && distros.value.length > 0)
const envOf = (path: string): string | null => wslLocation(path)?.distro.toLowerCase() ?? null
// Nothing picked yet: the default project of the settings, else the first in the sidebar.
const picked = computed(() => projects.get(ui.homeProjectId) ?? projects.get(settings.settings.defaults.projectId))
const environment = ref<string | null>(picked.value ? (wslLocation(picked.value.path)?.distro ?? null) : null)
const inEnvironment = (path: string) => !environments.value || envOf(path) === (environment.value?.toLowerCase() ?? null)

const project = computed(() =>
  picked.value && inEnvironment(picked.value.path) ? picked.value : (projects.projects.find((p) => inEnvironment(p.path)) ?? (environments.value ? undefined : projects.projects[0])),
)
watch(picked, (p) => {
  if (p) environment.value = wslLocation(p.path)?.distro ?? null
})
const openingEnvironment = ref(false)

const { keysOf } = useShortcutKeys()
/** What isn't to be seen on the page: the searches and the commands of the composer. */
const hints = computed(() =>
  [
    { keys: keysOf('chats'), label: 'Chats suchen' },
    { keys: keysOf('commands'), label: 'Befehle' },
    { keys: '/', label: 'Skills und Vorlagen' },
    { keys: '@', label: 'Dateien' },
    { keys: '!', label: 'Shell' },
  ].filter((hint) => hint.keys),
)

const RECENT_PROJECTS = 6
const now = useClock(60_000)
/** The projects worked in last, to pick with one click; the one picked is among them and marked. */
const recent = computed(() =>
  recentProjects(
    projects.projects.filter((p) => inEnvironment(p.path)),
    sessions.metas,
    RECENT_PROJECTS,
  ),
)

/** Another environment: its first project, or the folder dialog in it when it has none yet. */
async function pickEnvironment(distro: string | null): Promise<void> {
  environment.value = distro
  if (project.value) {
    ui.homeProjectId = project.value.id
    return
  }
  await pickFolder()
}
// `@` completes files of the project picked here.
provideProjectPath(computed(() => project.value?.path ?? null))
const anyReady = computed(() => providers.available.length > 0)
/** The switch mid-chat is only worth telling about with more than one CLI on. */
const tagline = computed(() => {
  const names = providers.offered.map((id) => PROVIDERS[id].name)
  return names.length > 1
    ? `${andList(names)} in einer Oberfläche – wechsle mitten im Chat, der Verlauf geht mit.`
    : `${names[0] ?? 'Deine CLI'} in einer eigenen Oberfläche, mit Dateien, Browser und Verlauf.`
})

async function pickFolder(): Promise<void> {
  let start = settings.settings.defaults.projectsFolder || undefined
  // In a distribution the dialog opens in its home folder (`\\wsl.localhost\<distro>\home\…`), which
  // may need it started first.
  const distro = environments.value ? environment.value : null
  if (distro) {
    openingEnvironment.value = true
    try {
      start = (await attempt(() => window.api.app.wslHome(distro), `WSL (${distro}) ließ sich nicht starten`)) ?? undefined
    } finally {
      openingEnvironment.value = false
    }
    if (!start) return
  }
  const path = await window.api.app.pickDirectory(start)
  if (!path) return
  const created = await attempt(() => projects.create({ path }), 'Projekt ließ sich nicht anlegen')
  if (created) ui.homeProjectId = created.id
}

/**
 * A new chat in the picked project (the folder asked for first when there is none), then `first` in it;
 * true once that went.
 */
async function start(first: (id: string) => Promise<unknown>, failed: string): Promise<boolean> {
  let target = project.value
  // Another device's folders aren't picked from here: it needs a project first (sidebar, on it).
  if (!target && device) return false
  if (!target) {
    await pickFolder()
    target = project.value
    if (!target) return false
  }
  starting.value = true
  try {
    const meta = await attempt(
      () =>
        sessions.create({
          projectId: target.id,
          provider: provider.value,
          account: account.value,
          model: model.value,
          effort: effort.value,
          permissionMode: mode.value,
          ultracode: provider.value === 'claude' ? ultracode.value : undefined,
          ...(teamsOn.value && team.value ? { team: true } : {}),
        }),
      'Chat ließ sich nicht anlegen',
    )
    if (!meta) return false
    ui.view = 'chat'
    return (await attempt(async () => (await first(meta.id), true), failed)) ?? false
  } finally {
    starting.value = false
  }
}

const composerRef = ref<InstanceType<typeof Composer> | null>(null)
/** A click picks the project; the next thing is the prompt. */
function pickRecent(id: string): void {
  ui.homeProjectId = id
  composerRef.value?.focus()
}

/** The start page's draft, per device whose start page it is. */
const draftKey = computed(() => (device ? `home:${device}` : 'home'))

/**
 * A prompt that didn't go stays: in the new chat's field when that is open by then, else back in the
 * start page's (the folder dialog cancelled, the chat not made).
 */
async function send(input: { text: string; images: string[] }): Promise<boolean> {
  const made: { chat?: string } = {}
  const sent = await start((id) => ((made.chat = id), sessions.send(id, input)), 'Senden fehlgeschlagen')
  if (sent || !made.chat) return sent
  composer.giveBack(made.chat, input)
  return true
}
// A command first (`!`): the chat begins with it, the first prompt then hands it to the CLI.
const runShell = (command: string) => start((id) => api.sessions.runShell(id, command), 'Befehl ließ sich nicht ausführen')
</script>

<template>
  <div data-drop-zone class="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
    <div class="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-6 py-10">
      <div class="flex flex-col items-center gap-3 text-center">
        <AppLogo class="size-12" />
        <h1 class="text-2xl font-semibold tracking-tight">Woran arbeiten wir?</h1>
        <!-- Whose start page this is: the chat runs there, with its folders and CLIs. -->
        <p v-if="deviceName" class="flex items-center gap-1.5 rounded-full border bg-card/60 px-2.5 py-0.5 text-xs text-muted-foreground">
          <MonitorIcon class="size-3.5" /> Auf {{ deviceName }}
        </p>
        <p class="text-sm text-muted-foreground">{{ tagline }}</p>
      </div>

      <div class="flex flex-col gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <EnvironmentPicker v-if="environments" :environment="environment" :distros="distros" @select="pickEnvironment" />
          <ProjectPicker
            :project="project"
            :filter="environments ? (p) => inEnvironment(p.path) : undefined"
            @select="(id) => (ui.homeProjectId = id)"
            @pick-folder="pickFolder"
          />
          <TeamModeToggle v-if="teamsOn" v-model="team" class="ml-auto" />
          <Spinner v-if="starting || openingEnvironment" class="size-4 text-muted-foreground" />
        </div>
        <Composer
          ref="composerRef"
          :provider="provider"
          :account="account"
          :model="model"
          :effort="effort"
          :mode="mode"
          :ultracode="ultracode"
          @update:provider="pickProvider"
          @update:account="pickAccount"
          @update:model="pickModel"
          @update:effort="pickEffort"
          @update:mode="pickMode"
          @update:ultracode="ultracode = $event"
          :disabled="!anyReady || starting || !canStart || (!project && !!device)"
          :draft-key="draftKey"
          autofocus
          @send="send"
          @shell="runShell"
        />
        <p v-if="!canStart" class="text-xs text-muted-foreground">{{ deviceName }} lässt dieses Gerät nur mitlesen: Neue Chats startest du dort.</p>
        <p v-else-if="!project && device" class="text-xs text-muted-foreground">Auf {{ deviceName }} gibt es noch kein Projekt. Leg dort eins an, dann geht es hier weiter.</p>
        <p v-else-if="!project && anyReady" class="text-xs text-muted-foreground">Mit dem ersten Prompt fragt Nexa nach dem Ordner, in dem gearbeitet wird.</p>
        <!-- What the CLIs lack is in the settings; here only that something does. -->
        <div v-if="providers.checked && !anyReady" class="flex items-center gap-3 rounded-xl border border-warning/40 bg-card/60 px-4 py-3 text-sm">
          <TriangleAlertIcon class="size-4 shrink-0 text-warning" />
          <span v-if="device" class="min-w-0 flex-1 text-muted-foreground">Auf {{ deviceName }} ist keine CLI bereit. Dort unter Einstellungen › CLIs steht, was fehlt.</span>
          <template v-else>
            <span class="min-w-0 flex-1 text-muted-foreground">Keine CLI ist bereit. Unter Einstellungen › CLIs siehst du, was fehlt.</span>
            <Button variant="outline" size="sm" @click="ui.openSettings('providers')">Öffnen</Button>
          </template>
        </div>
      </div>

      <!-- With one project there is nothing to pick. -->
      <section v-if="recent.length > 1" aria-labelledby="recent-projects" class="flex flex-col gap-2">
        <h2 id="recent-projects" class="text-xs font-medium text-muted-foreground">Zuletzt genutzte Projekte</h2>
        <div class="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2">
          <button
            v-for="r in recent"
            :key="r.project.id"
            type="button"
            :aria-pressed="r.project.id === project?.id"
            v-tooltip.bottom="r.project.path"
            :class="
              cn(
                'flex min-w-0 items-center gap-2 rounded-lg border bg-card/40 px-3 py-2 text-left text-2sm transition-colors outline-none hover:bg-card focus-visible:ring-3 focus-visible:ring-ring/50',
                r.project.id === project?.id && 'border-primary/50 bg-primary/5',
              )
            "
            @click="pickRecent(r.project.id)"
          >
            <FolderIcon :class="cn('size-3.5 shrink-0 text-muted-foreground', r.project.id === project?.id && 'text-primary')" />
            <span class="min-w-0 flex-1 truncate font-medium">{{ r.project.name }}</span>
            <span class="shrink-0 text-2xs text-muted-foreground tabular-nums">{{ formatAge(r.usedAt, now) }}</span>
          </button>
        </div>
      </section>

      <p class="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-3sm text-muted-foreground">
        <span v-for="hint in hints" :key="hint.label" class="flex items-center gap-1.5"><Kbd>{{ hint.keys }}</Kbd> {{ hint.label }}</span>
      </p>
    </div>
  </div>
</template>
