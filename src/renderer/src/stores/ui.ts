import { useEventListener, useMediaQuery } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import type { SettingsImportPreview } from '@shared/settings-transfer'
import type { PromptTemplate } from '@shared/prompt-templates'
import type { ThemeContent } from '@shared/themes/types'
import type { PromptTarget } from '@shared/types'
import { isChatWindow } from '@/lib/chat-window'
import type { SettingsAnchor } from '@/lib/settings-index'
import { parseSidebarWidth } from '@/lib/sidebar-width'
import { useChatWindowsStore } from './chat-windows'

export type MainView = 'chat' | 'home' | 'inbox' | 'artifacts' | 'scheduled' | 'usage'
/** The pages of the sidebar's buttons, in place of a chat or the start page. */
export const PAGE_VIEWS: readonly MainView[] = ['inbox', 'artifacts', 'scheduled', 'usage']
export type SettingsSection =
  | 'general'
  | 'appearance'
  | 'accounts'
  | 'usage'
  | 'providers'
  | 'cliConfig'
  | 'chat'
  | 'shortcuts'
  | 'tools'
  | 'notifications'
  | 'devices'
  | 'api'
  | 'updates'
  | 'about'
/** The chats by project, only those that run, or all of them by time in place of the projects. */
export type SidebarFilter = 'all' | 'live' | 'recent'
const SIDEBAR_FILTERS: readonly SidebarFilter[] = ['all', 'live', 'recent']
/** Narrower than this, a sidebar beside the page would leave it too little room. */
const NARROW_WINDOW = '(max-width: 999px)'
/** The quick open's modes by what the query starts with: chats (nothing), commands (`>`), help (`?`). */
export type PalettePrefix = '' | '>' | '?'

export function palettePrefix(query: string): PalettePrefix {
  return query.startsWith('>') ? '>' : query.startsWith('?') ? '?' : ''
}

/** What `ThemeEditorDialog` edits: a theme of the user (`id`), or a new one that starts with the colors of `from`. */
export type ThemeEditorRequest = { mode: 'edit'; id: string } | { mode: 'create'; from: ThemeContent }

export interface ConfirmOptions {
  title: string
  description?: string
  /** Shown in a monospace box below the title, e.g. a folder. */
  code?: string
  /** `alert` only has a single button. */
  kind?: 'confirm' | 'alert'
  confirmText?: string
  cancelText?: string
  destructive?: boolean
  /** Shows a warning symbol next to the title. */
  warning?: boolean
  /** A text field below the description (see `ask`). */
  input?: { value?: string; placeholder?: string }
}

interface ConfirmAnswer {
  ok: boolean
  text: string
}

/** Between two questions of the confirmation dialog: the first fades out (100 ms), the next one comes. */
const NEXT_CONFIRM_MS = 150

function stored<T extends string>(key: string, fallback: T): T {
  try {
    return (localStorage.getItem(key) as T | null) ?? fallback
  } catch {
    return fallback
  }
}

function parseList(raw: string): string[] {
  try {
    const list = JSON.parse(raw) as unknown
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage off: only for this run.
  }
}

/** What the window shows: the main view, the sidebar, dialogs, the panel with a subagent's work. */
export const useUiStore = defineStore('ui', () => {
  const view = ref<MainView>('home')
  const sidebarOpen = ref(stored('nexa.sidebar', 'open') === 'open')
  /**
   * In a narrow window the sidebar is its strip, and opens over the page (`sidebarOverlay`). What the
   * user chose for a wide one (`sidebarOpen`) stays, and counts again once there is room.
   */
  const narrow = useMediaQuery(NARROW_WINDOW)
  const sidebarOverlay = ref(false)
  watch(narrow, () => (sidebarOverlay.value = false))
  /** Wide beside the page. */
  const sidebarDocked = computed(() => !narrow.value && sidebarOpen.value)
  /** Its chats are in sight, beside the page or over it. */
  const sidebarShown = computed(() => (narrow.value ? sidebarOverlay.value : sidebarOpen.value))
  /** The sidebar as wide as the user dragged it (px); null: as the stylesheet has it. */
  const sidebarWidth = ref(parseSidebarWidth(stored('nexa.sidebarWidth', '')))
  watch(sidebarWidth, (width) => remember('nexa.sidebarWidth', width === null ? '' : String(width)))
  /** For the window's root, whose title bar and sidebar share the width; in a window grown narrow the page keeps its room. */
  const sidebarStyle = computed(() => (sidebarWidth.value === null ? undefined : { '--sidebar-width': `min(${sidebarWidth.value}px, 45vw)` }))
  /** Whether the sidebar's pages were icons in a row last (`appearance.compactNav`): the skeleton shows before the settings are there. */
  const compactNavAtStart = stored('nexa.compactNav', 'on') === 'on'
  const keepCompactNav = (on: boolean) => remember('nexa.compactNav', on ? 'on' : 'off')
  /** The agent whose work the chat shows in place of the main thread; null: the main thread. */
  const agentId = ref<string | null>(null)
  /** The shell unfolded in the dock (one at a time): its tool item, or a start command of the project (`startShellId`). */
  const shellId = ref<string | null>(null)
  /** The shells above the composer as one line: a server runs for hours, folded once is enough. */
  const shellDockFolded = ref(stored<'open' | 'folded'>('nexa.shellDock', 'open') === 'folded')
  watch(shellDockFolded, (folded) => remember('nexa.shellDock', folded ? 'folded' : 'open'))
  /** The project a new chat goes to (home view). */
  const homeProjectId = ref<string | null>(null)
  /** Folders in projects the sidebar shows open (see lib/session-tree.ts); closed by default, as many as there are. */
  const openFolders = ref(new Set<string>(parseList(stored('nexa.openFolders', '[]'))))
  function toggleFolder(id: string, open?: boolean): void {
    const next = new Set(openFolders.value)
    if (open ?? !next.has(id)) next.add(id)
    else next.delete(id)
    openFolders.value = next
    remember('nexa.openFolders', JSON.stringify([...next]))
  }
  /**
   * Groups of projects the sidebar shows folded (shared/project-tree.ts), by device and folder: open by
   * default, they are there to be seen.
   */
  const closedGroups = ref(new Set<string>(parseList(stored('nexa.closedGroups', '[]'))))
  function toggleGroup(key: string, open?: boolean): void {
    const next = new Set(closedGroups.value)
    if (open ?? next.has(key)) next.delete(key)
    else next.add(key)
    closedGroups.value = next
    remember('nexa.closedGroups', JSON.stringify([...next]))
  }
  /** Separators whose projects without new chats show all the same (`quietProjects`, SidebarTree), by device and separator. */
  const quietShown = ref(new Set<string>(parseList(stored('nexa.quietShown', '[]'))))
  function toggleQuiet(key: string): void {
    const next = new Set(quietShown.value)
    if (!next.delete(key)) next.add(key)
    quietShown.value = next
    remember('nexa.quietShown', JSON.stringify([...next]))
  }
  /** Projects a chat was opened in or shown since the start, by device and project: they stay in sight, however old their chats. */
  const awakeProjects = ref(new Set<string>())
  function wakeProject(key: string): void {
    if (!awakeProjects.value.has(key)) awakeProjects.value = new Set([...awakeProjects.value, key])
  }
  /** The pinned chats on top of the sidebar; they are there to be seen, so open until folded. */
  const pinnedOpen = ref(stored<'open' | 'folded'>('nexa.pinned', 'open') === 'open')
  watch(pinnedOpen, (open) => remember('nexa.pinned', open ? 'open' : 'folded'))
  /** Which chats the sidebar shows: all in their projects, those that run (`live`, lib/chat-state.ts), or by time. */
  const sidebarFilter = ref<SidebarFilter>(SIDEBAR_FILTERS.find((filter) => filter === stored('nexa.sidebarFilter', 'all')) ?? 'all')
  /** Only the chats with this tag (shared/session-tags.ts) in the projects of the sidebar; null: all. */
  const sidebarTag = ref<string | null>(stored('nexa.sidebarTag', '') || null)
  /**
   * Under „Aktiv“ or a tag every separator, project and folder shows open, so the chats it leaves are in
   * sight. What the user folds there (keys of useSidebarFold) stays folded only until the filter changes.
   */
  const liveFolded = ref(new Set<string>())
  function toggleLiveFold(key: string): void {
    const next = new Set(liveFolded.value)
    if (!next.delete(key)) next.add(key)
    liveFolded.value = next
  }
  watch(sidebarFilter, (filter) => {
    remember('nexa.sidebarFilter', filter)
    liveFolded.value = new Set()
  })
  watch(sidebarTag, (tag) => {
    remember('nexa.sidebarTag', tag ?? '')
    liveFolded.value = new Set()
  })
  /** Opens what was folded under „Aktiv“ or a tag (keys of useSidebarFold). */
  function openLive(keys: readonly string[]): void {
    if (!keys.some((key) => liveFolded.value.has(key))) return
    const next = new Set(liveFolded.value)
    for (const key of keys) next.delete(key)
    liveFolded.value = next
  }
  /**
   * A chat the sidebar is to show (opened from the quick open): what folds it away opens, then its row
   * scrolls into view and flashes (Sidebar), which clears it. `at`: the same chat asked for again.
   */
  const sidebarReveal = ref<{ device: string | null; id: string; at: number } | null>(null)
  /** The chat whose tags the dialog edits, on its device (null: this one); null: closed. */
  const tagsRequest = ref<{ device: string | null; id: string } | null>(null)
  /**
   * The order the user dragged the pinned chats on top into, by `chatKey` (lib/session-tree.ts). It
   * mixes the chats of several devices, so it stays on this one. Shared by the windows of the app.
   */
  const pinnedOrder = ref<string[]>(parseList(stored('nexa.pinnedOrder', '[]')))
  useEventListener('storage', (event: StorageEvent) => {
    if (event.key === 'nexa.pinnedOrder') pinnedOrder.value = parseList(event.newValue ?? '[]')
  })
  function arrangePinned(order: readonly string[]): void {
    pinnedOrder.value = [...order]
    remember('nexa.pinnedOrder', JSON.stringify(pinnedOrder.value))
  }
  /** A chat pinned or let go: out of the order, so pinned again it comes on top as one pinned anew. */
  function forgetPinned(key: string): void {
    if (pinnedOrder.value.includes(key)) arrangePinned(pinnedOrder.value.filter((k) => k !== key))
  }
  /** Other devices folded in the sidebar (Remote Control): open by default, their chats are why they are there. */
  const foldedDevices = ref(new Set<string>(parseList(stored('nexa.foldedDevices', '[]'))))
  function toggleDevice(id: string): void {
    const next = new Set(foldedDevices.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    foldedDevices.value = next
    remember('nexa.foldedDevices', JSON.stringify([...next]))
  }
  /**
   * Other devices the user hid here: not in the sidebar nor among the pinned, not loaded nor watched.
   * Only this device forgets them; Einstellungen › Geräte shows them again.
   */
  const hiddenDevices = ref(new Set<string>(parseList(stored('nexa.hiddenDevices', '[]'))))
  function setDeviceHidden(id: string, hidden: boolean): void {
    if (hiddenDevices.value.has(id) === hidden) return
    const next = new Set(hiddenDevices.value)
    if (hidden) next.add(id)
    else next.delete(id)
    hiddenDevices.value = next
    remember('nexa.hiddenDevices', JSON.stringify([...next]))
  }

  /** The settings are a dialog over whatever the window shows. */
  const settingsOpen = ref(false)
  const settingsSection = ref<SettingsSection>('general')
  /** A card or row the settings scroll to once they show it (from the quick open); cleared there. */
  const settingsAnchor = ref<SettingsAnchor | null>(null)
  const themeEditorRequest = ref<ThemeEditorRequest | null>(null)

  function toggleSidebar(): void {
    if (narrow.value) {
      sidebarOverlay.value = !sidebarOverlay.value
      return
    }
    sidebarOpen.value = !sidebarOpen.value
    remember('nexa.sidebar', sidebarOpen.value ? 'open' : 'closed')
  }

  /** Without `section` they open at the start, „Allgemein“, not where they were left. */
  function openSettings(section: SettingsSection = 'general', anchor?: SettingsAnchor): void {
    selectSettings(section)
    settingsAnchor.value = anchor ?? null
    settingsOpen.value = true
  }

  /** The quick open at the top of the window; what is typed decides what it searches. */
  const paletteOpen = ref(false)
  const paletteQuery = ref('')

  /** Opens the quick open in a mode; its shortcut again while it shows that mode closes it, as in VS Code. */
  function openPalette(prefix: PalettePrefix = ''): void {
    // A chat's own window has none: the main window opens it.
    if (isChatWindow) {
      void useChatWindowsStore().toMain({ kind: 'palette', query: prefix })
      return
    }
    if (paletteOpen.value && palettePrefix(paletteQuery.value) === prefix) {
      paletteOpen.value = false
      return
    }
    paletteQuery.value = prefix
    paletteOpen.value = true
  }

  function selectSettings(section: SettingsSection): void {
    settingsSection.value = section
  }

  /**
   * A prompt the chat is to glide to once it shows that chat (the usage page opens a chat where a call
   * or message came from); the chat clears it. `at`: the same prompt asked for again.
   */
  const promptRequest = ref<{ sessionId: string; promptId: string; at: number } | null>(null)

  /** Counts the requests for the search in the open chat (from the quick open); the chat opens it. */
  const findRequest = ref(0)
  function findInChat(): void {
    findRequest.value++
  }

  /** The project or separator whose prompt the prompt dialog edits; null: closed. */
  const promptTarget = ref<PromptTarget | null>(null)

  /** The dialog for clearing up chats, with the project it starts with (null: all); undefined: closed. */
  const cleanupProject = ref<string | null | undefined>(undefined)

  /** The prompt template the dialog edits (`edit`: its name now, null for a new one), with what its fields start with; null: closed. */
  const templateRequest = ref<{ edit: string | null; template: Partial<PromptTemplate> } | null>(null)

  /** The project whose start commands the dialog edits; null: closed. */
  const startCommandsProject = ref<string | null>(null)
  /** The dialog for a new chat in a worktree: the project it is asked from, the repository's folder; null: closed. */
  const worktreeRequest = ref<{ projectId: string; folder: string } | null>(null)
  /** What a settings file would change, shown for the user to pick (SettingsImportDialog); null: closed. */
  const settingsImport = shallowRef<SettingsImportPreview | null>(null)

  const confirmState = ref<(ConfirmOptions & { open: boolean }) | null>(null)
  /** The question shown, and those that wait for it: one never answers another one with No. */
  let shownConfirm: ((answer: ConfirmAnswer) => void) | null = null
  const waitingConfirms: { options: ConfirmOptions; resolve: (answer: ConfirmAnswer) => void }[] = []
  /** What the text field of the question shown holds. */
  const confirmInput = ref('')

  function showNextConfirm(): void {
    const next = waitingConfirms.shift()
    if (!next) return
    shownConfirm = next.resolve
    confirmInput.value = next.options.input?.value ?? ''
    confirmState.value = { ...next.options, open: true }
  }

  function question(options: ConfirmOptions): Promise<ConfirmAnswer> {
    return new Promise((resolve) => {
      waitingConfirms.push({ options, resolve })
      if (!shownConfirm) showNextConfirm()
    })
  }

  /** Asks in the confirmation dialog; while it asks something else, this one waits its turn. */
  async function confirm(options: ConfirmOptions): Promise<boolean> {
    return (await question(options)).ok
  }

  /** Asks for a text, e.g. a name (Electron has no `prompt()`); null when cancelled or left empty. */
  async function ask(options: ConfirmOptions & { input: NonNullable<ConfirmOptions['input']> }): Promise<string | null> {
    const answer = await question(options)
    return answer.ok && answer.text.trim() ? answer.text.trim() : null
  }

  function settleConfirm(result: boolean): void {
    const resolve = shownConfirm
    if (!resolve) return
    shownConfirm = null
    if (confirmState.value) confirmState.value = { ...confirmState.value, open: false }
    resolve({ ok: result, text: confirmInput.value })
    // Once the dialog has gone, so the next one is seen to be another question.
    if (waitingConfirms.length > 0) setTimeout(() => shownConfirm ?? showNextConfirm(), NEXT_CONFIRM_MS)
  }

  return {
    view,
    sidebarOpen,
    sidebarOverlay,
    sidebarDocked,
    sidebarShown,
    sidebarWidth,
    sidebarStyle,
    quietShown,
    toggleQuiet,
    awakeProjects,
    wakeProject,
    compactNavAtStart,
    keepCompactNav,
    agentId,
    shellId,
    shellDockFolded,
    homeProjectId,
    openFolders,
    toggleFolder,
    closedGroups,
    toggleGroup,
    pinnedOpen,
    sidebarFilter,
    sidebarTag,
    tagsRequest,
    liveFolded,
    toggleLiveFold,
    openLive,
    sidebarReveal,
    promptRequest,
    pinnedOrder,
    arrangePinned,
    forgetPinned,
    foldedDevices,
    toggleDevice,
    hiddenDevices,
    setDeviceHidden,
    settingsOpen,
    settingsSection,
    settingsAnchor,
    paletteOpen,
    paletteQuery,
    openPalette,
    findRequest,
    findInChat,
    themeEditorRequest,
    promptTarget,
    cleanupProject,
    startCommandsProject,
    templateRequest,
    worktreeRequest,
    settingsImport,
    confirmState,
    confirmInput,
    toggleSidebar,
    openSettings,
    selectSettings,
    confirm,
    ask,
    settleConfirm,
  }
})
