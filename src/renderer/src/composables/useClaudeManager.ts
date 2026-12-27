import { readonly, ref } from 'vue'
import type { ClaudeManagerFound } from '@shared/import-ipc'

/**
 * Whether the Claude Manager is on this computer, for what Nexa shows of it. Its import shows while its
 * data is there (`found`; the data stays after an uninstall, and so do the logins Nexa's accounts use in
 * it); hints at what the Claude Manager does show only while it is installed (`installed`, asked where
 * a hint is due: on Windows it starts programs to look through the registry). Neither: nothing of it.
 */
const found = ref<ClaudeManagerFound | null>(null)
let loaded: Promise<void> | null = null

async function load(): Promise<void> {
  found.value = await window.api.claudeManager.detect().catch(() => null)
}

export const claudeManagerInstalled = (): Promise<boolean> => window.api.claudeManager.installed().catch(() => false)

export function useClaudeManager() {
  loaded ??= load()
  return {
    found: readonly(found),
    /** Asks again, e.g. when the settings open: it may have been uninstalled meanwhile. */
    refresh: () => (loaded = load()),
    ready: () => loaded!,
  }
}
