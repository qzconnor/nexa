import { computed, ref } from 'vue'
import { PROVIDER_IDS, type ProviderId } from '@shared/chat'
import { enabledProviders, offeredProviders, providerTogglePatch } from '@shared/providers'
import type { CommandOption, ModelDefaults, ModelOption, ProviderStatus, ProviderUsage } from '@shared/types'
import { errorMessage } from '@/lib/errors'
import { apiOf, scopedStore } from './device'
import { useSettingsStore } from './settings'

/** A CLI's models asked for; `fresh`: from the CLI itself, not main's kept list. */
interface ModelsLoad {
  list: Promise<ModelOption[]>
  fresh: boolean
}

/**
 * The CLIs of a device (`scopedStore`): installed and logged in, switched on or off, their models, the
 * usage of every account's plan.
 */
export const useProvidersStore = scopedStore('providers', (device) => {
  const api = apiOf(device)
  const settings = useSettingsStore(device)
  let listening = false
  const statuses = ref<ProviderStatus[]>([])
  const usage = ref<ProviderUsage[]>([])
  const models = ref<Partial<Record<ProviderId, ModelOption[]>>>({})
  /** Why a CLI's models couldn't be listed, in words; gone with the next try. */
  const modelErrors = ref<Partial<Record<ProviderId, string>>>({})
  /** The CLI is asked anew for its models, on the user's „Neu laden“ (`fresh`). */
  const reloadingModels = ref<Partial<Record<ProviderId, boolean>>>({})
  const detecting = ref(false)
  const loading = new Map<ProviderId, ModelsLoad>()

  const byId = computed(() => Object.fromEntries(statuses.value.map((s) => [s.id, s])) as Partial<Record<ProviderId, ProviderStatus>>)
  /** Checked at least once. */
  const checked = computed(() => statuses.value.some((s) => s.checkedAt > 0))
  const installed = computed(() => PROVIDER_IDS.filter((id) => byId.value[id]?.installed))
  /** Switched on in the settings (installed or not). */
  const enabled = computed(() => enabledProviders(settings.settings))
  /** What chats can use: installed and switched on. */
  const available = computed(() => installed.value.filter((id) => enabled.value.includes(id)))
  /** Switched on and offered to choose from: a CLI with `untilInstalled` only once it was found. */
  const offered = computed(() => offeredProviders(settings.settings, installed.value))

  function status(id: ProviderId): ProviderStatus | undefined {
    return byId.value[id]
  }

  /** Switches a CLI on or off for Nexa; false when it isn't allowed (the last one that is on). */
  async function setEnabled(id: ProviderId, on: boolean): Promise<boolean> {
    const patch = providerTogglePatch(settings.settings, id, on)
    if (!patch) return settings.settings[id].enabled === on
    await settings.update(patch)
    if (on) {
      // It wasn't asked while off: its models and limits are new.
      if (byId.value[id]?.installed) void loadModels(id)
      void api.usage.refresh().then((next) => (usage.value = next))
    }
    return true
  }

  function usageOf(accountId: string): ProviderUsage | undefined {
    return usage.value.find((u) => u.accountId === accountId)
  }

  async function load(): Promise<void> {
    const [list, current] = await Promise.all([api.providers.list(), api.usage.get()])
    statuses.value = list
    usage.value = current
    for (const s of list) if (s.installed && settings.settings[s.id].enabled) void loadModels(s.id)
    if (listening) return
    listening = true
    api.providers.onChanged((next) => {
      statuses.value = next
      // A CLI that was installed or logged in meanwhile may have other models.
      for (const s of next) if (s.installed && settings.settings[s.id].enabled && !models.value[s.id]?.length) void loadModels(s.id)
    })
    api.usage.onChanged((next) => (usage.value = next))
  }

  async function refresh(): Promise<void> {
    detecting.value = true
    try {
      statuses.value = await api.providers.refresh()
      usage.value = await api.usage.refresh()
    } finally {
      detecting.value = false
    }
  }

  /**
   * A CLI's models; the list shown stays until the answer. Main keeps them a while (until an update of
   * the CLI); `fresh` asks the CLI again in any case.
   */
  function loadModels(id: ProviderId, fresh = false): Promise<ModelOption[]> {
    const pending = loading.get(id)
    if (pending && (!fresh || pending.fresh)) return pending.list
    if (modelErrors.value[id]) modelErrors.value = { ...modelErrors.value, [id]: undefined }
    if (fresh) reloadingModels.value = { ...reloadingModels.value, [id]: true }
    // After a load under way: its older list mustn't come last.
    const entry: ModelsLoad = {
      fresh,
      list: (pending?.list ?? Promise.resolve())
        .then(() => api.providers.models(id, fresh))
        .then((list) => {
          models.value = { ...models.value, [id]: list }
          return list
        })
        .catch((error) => {
          // Else the list would show „loading“ for good, with no way to try again.
          modelErrors.value = { ...modelErrors.value, [id]: errorMessage(error) }
          return [] as ModelOption[]
        })
        .finally(() => {
          if (loading.get(id) === entry) loading.delete(id)
          if (fresh) reloadingModels.value = { ...reloadingModels.value, [id]: false }
        }),
    }
    loading.set(id, entry)
    return entry.list
  }

  // The CLI answers these from caches of its own, but every question is a round trip to main; a chat
  // that asks again on every keystroke would wait for nothing new.
  const commandCache = new Map<string, { at: number; list: Promise<CommandOption[]> }>()
  const defaultsCache = new Map<string, Promise<ModelDefaults>>()

  /** The slash commands, MCP prompts and skills of a CLI in a folder; asked again after `maxAgeMs`. */
  function commands(id: ProviderId, account: string | undefined, cwd: string | null, maxAgeMs = 30_000): Promise<CommandOption[]> {
    const key = `${id}\0${account ?? ''}\0${cwd}`
    const cached = commandCache.get(key)
    if (cached && Date.now() - cached.at < maxAgeMs) return cached.list
    const list = api.providers.commands(id, account, cwd).catch(() => cached?.list ?? ([] as CommandOption[]))
    commandCache.set(key, { at: Date.now(), list })
    return list
  }

  /** What a model starts with when nothing is chosen: its effort, Claude's Ultracode. */
  function modelDefaults(id: ProviderId, account: string | undefined, model: string): Promise<ModelDefaults> {
    const key = `${id}\0${account ?? ''}\0${model}`
    let pending = defaultsCache.get(key)
    if (!pending) {
      pending = api.providers.modelDefaults(id, account, model).catch(() => {
        // A failed probe is asked again next time instead of staying empty.
        defaultsCache.delete(key)
        return {} as ModelDefaults
      })
      defaultsCache.set(key, pending)
    }
    return pending
  }

  return {
    statuses,
    usage,
    models,
    modelErrors,
    reloadingModels,
    detecting,
    checked,
    installed,
    enabled,
    available,
    offered,
    status,
    usageOf,
    setEnabled,
    load,
    refresh,
    loadModels,
    commands,
    modelDefaults,
  }
})
