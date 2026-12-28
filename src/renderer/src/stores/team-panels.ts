import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'

const OPEN_KEY = 'nexa.team-open'
/** Chats whose panel opened by itself once: closed, it stays closed. */
const SHOWN_KEY = 'nexa.team-shown'
const WIDTH_KEY = 'nexa.teamWidth'
/** Chats remembered, the latest ones; a deleted chat's ages out. */
export const MAX_REMEMBERED = 200
export const MIN_TEAM_WIDTH = 260
export const DEFAULT_TEAM_WIDTH = 340

function readIds(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as unknown
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage full or blocked: only for this run.
  }
}

/** Adds or removes a chat in what is saved, not in this window's set: a chat's own window writes it meanwhile. */
function saveId(key: string, id: string, there: boolean): void {
  const next = readIds(key).filter((other) => other !== id)
  if (there) next.push(id)
  store(key, JSON.stringify(next.slice(-MAX_REMEMBERED)))
}

function readWidth(): number {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY))
    return value >= MIN_TEAM_WIDTH ? value : DEFAULT_TEAM_WIDTH
  } catch {
    return DEFAULT_TEAM_WIDTH
  }
}

/**
 * Which chats show their team (their helpers, shared/team.ts) beside them: each by itself, as the files
 * and the terminal, kept for the next start; one width for all.
 */
export const useTeamPanelsStore = defineStore('team-panels', () => {
  const open = reactive(new Set(readIds(OPEN_KEY)))
  const width = ref(readWidth())

  const isOpen = (sessionId: string | null | undefined): boolean => !!sessionId && open.has(sessionId)

  function setOpen(sessionId: string, value: boolean): void {
    if (value === open.has(sessionId)) return
    if (value) open.add(sessionId)
    else open.delete(sessionId)
    saveId(OPEN_KEY, sessionId, value)
  }

  const toggle = (sessionId: string): void => setOpen(sessionId, !open.has(sessionId))

  /** The chat on screen has helpers: the first time its panel opens by itself. */
  function helpersShown(sessionId: string): void {
    if (readIds(SHOWN_KEY).includes(sessionId)) return
    saveId(SHOWN_KEY, sessionId, true)
    setOpen(sessionId, true)
  }

  function setWidth(value: number): void {
    width.value = Math.max(MIN_TEAM_WIDTH, Math.round(value))
  }

  const saveWidth = (): void => store(WIDTH_KEY, String(width.value))

  return { isOpen, setOpen, toggle, helpersShown, width, setWidth, saveWidth }
})
