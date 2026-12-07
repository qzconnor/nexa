import { defineStore } from 'pinia'
import { reactive } from 'vue'

const STORAGE_KEY = 'nexa.file-tree-open'
/** Chats whose open panel is remembered, the most recently opened ones; a deleted chat's ages out. */
export const MAX_OPEN_CHATS = 200

/** The chats whose panel is open as saved, the most recently opened last. */
function readSaved(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as unknown
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/**
 * Which chats show the file panel beside them: each by itself, as the terminal, kept for the next
 * start. Session ids are unique across devices, so one list serves the chats of all of them. Apart
 * from the trees (`file-tree.ts`), so a chat's own window hands it over without loading them.
 */
export const useFilePanelsStore = defineStore('file-panels', () => {
  const open = reactive(new Set(readSaved()))

  const isOpen = (sessionId: string | null | undefined): boolean => !!sessionId && open.has(sessionId)

  function setOpen(sessionId: string, value: boolean): void {
    if (value === open.has(sessionId)) return
    if (value) open.add(sessionId)
    else open.delete(sessionId)
    try {
      // What is saved, not this window's set: a chat's own window opens and closes its panel meanwhile.
      const next = readSaved().filter((id) => id !== sessionId)
      if (value) next.push(sessionId)
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next.slice(-MAX_OPEN_CHATS)))
    } catch {
      // Storage full or blocked: open only for this run.
    }
  }

  function toggle(sessionId: string): void {
    setOpen(sessionId, !open.has(sessionId))
  }

  return { isOpen, setOpen, toggle }
})
