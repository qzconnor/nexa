import { ancestorKeys, nestProjects, projectKey } from '@shared/project-tree'
import { isSectionRoot, sectionIdOf } from '@shared/sections'
import { hasTag } from '@shared/session-tags'
import type { Project, ProjectSection, SessionMeta, SessionMoveInput } from '@shared/types'
import { toast } from 'vue-sonner'
import type { ChatAction } from '@/lib/chat-menu'
import { isChatWindow } from '@/lib/chat-window'
import { groupState, isLive, type ChatState, type GroupState } from '@/lib/chat-state'
import { attempt, toastError } from '@/lib/errors'
import { foldersOf, projectTree } from '@/lib/session-tree'
import { useChatWindowsStore } from '@/stores/chat-windows'
import { apiOf, useDevice, useShownDeviceStore } from '@/stores/device'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { UNDO_MS, useChatRemoval } from './useChatRemoval'
import { foldKey } from './useSidebarFold'

export type { ChatState } from '@/lib/chat-state'

/**
 * What the sidebar's chats and the quick open do with a chat, in one place: with the chats of the
 * device the component shows (`useDevice`), this one's or another's; or of `of`, for the quick open
 * and the shortcuts, which list every device's chats outside any `DeviceScope`.
 */
export function useChatActions(of?: string | null) {
  const device = of === undefined ? useDevice() : of
  const sessions = useSessionsStore(device)
  const projects = useProjectsStore(device)
  const ui = useUiStore()
  const settings = useSettingsStore()
  const removal = useChatRemoval(device)
  const api = apiOf(device)
  const shown = useShownDeviceStore()

  function state(id: string): ChatState {
    const status = sessions.runtime(id).status
    if (status === 'running' || status === 'starting') return 'running'
    if (status === 'waiting') return 'waiting'
    if (status === 'error') return 'error'
    return sessions.unread.has(id) ? 'unread' : null
  }

  /** What the chats of a folded project, folder or separator show as one. */
  function group(chats: readonly SessionMeta[]): GroupState {
    return groupState(chats.map((meta) => state(meta.id)))
  }

  /** Its CLI works on it or waits for an answer: it can't move now (see SessionService.move). */
  function working(id: string): boolean {
    const now = state(id)
    return now === 'running' || now === 'waiting'
  }

  async function open(id: string): Promise<void> {
    // In another window: that one comes to the front, or the main window shows it.
    const windows = useChatWindowsStore()
    if (!device && windows.elsewhere(id)) return windows.show(id)
    ui.view = 'chat'
    await attempt(() => sessions.open(id), 'Chat ließ sich nicht öffnen')
  }

  /** The start page of the device, with the project a new chat goes to (null: the last one used there). */
  function newChat(projectId: string | null = null): void {
    // A chat's own window has none: the main window shows it.
    if (isChatWindow) {
      void useChatWindowsStore().toMain({ kind: 'new', projectId })
      return
    }
    ui.homeProjectId = projectId
    sessions.close()
    shown.show(device)
    ui.view = 'home'
  }

  /** To `title`, as typed in its row in the sidebar; without one a dialog asks for it. */
  async function rename(meta: SessionMeta, title?: string): Promise<void> {
    const next = title ?? (await ui.ask({ title: 'Chat umbenennen', input: { value: meta.title }, confirmText: 'Umbenennen' }))
    if (next && next !== meta.title) await attempt(() => sessions.update(meta.id, { title: next }), 'Umbenennen ging nicht')
  }

  /** Into another project or a folder in it; the sidebar then shows it there, whatever was folded. */
  async function move(meta: SessionMeta, target: SessionMoveInput): Promise<void> {
    const moved = await attempt(() => sessions.move(meta.id, target), 'Chat nicht verschoben')
    if (moved) reveal(moved)
  }

  /** Into a folder the user picks, starting at the one it works in. */
  async function moveElsewhere(meta: SessionMeta): Promise<void> {
    const folder = await window.api.app.pickDirectory(sessions.cwdOf(meta) ?? undefined)
    if (folder) await move(meta, { folder })
  }

  /** Opens what the sidebar folded around the chat: its separator, project and folders, under „Alle“ and under a filter. */
  function reveal(meta: SessionMeta): void {
    const project = projects.get(meta.projectId)
    if (!project) return
    ui.wakeProject(`${device ?? ''}\n${project.id}`)
    const section = projects.sections.find((s) => s.id === sectionIdOf(project, projects.sections))
    if (section?.collapsed) void attempt(() => projects.updateSection(section.id, { collapsed: false }))
    if (project.collapsed) void attempt(() => projects.update(project.id, { collapsed: false }))
    const folders = foldersOf(projectTree(project.id, project.path, sessions.byProject(project.id)), meta.id)
    for (const id of folders) ui.toggleFolder(id, true)
    // Nested, the projects and groups it stands in open too.
    const around = section && settings.settings.appearance.nestProjects ? nodesAround(project, section) : []
    for (const key of around) {
      const outer = key.startsWith('p:') ? projects.get(key.slice(2)) : undefined
      if (outer?.collapsed) void attempt(() => projects.update(outer.id, { collapsed: false }))
      else if (!outer) ui.toggleGroup(`${device ?? ''}\n${key}`, true)
    }
    ui.openLive([
      ...(section ? [foldKey(device, 'section', section.id)] : []),
      ...around.map((key) => (key.startsWith('p:') ? foldKey(device, 'project', key.slice(2)) : foldKey(device, 'group', key))),
      foldKey(device, 'project', project.id),
      ...folders.map((id) => foldKey(device, 'folder', id)),
    ])
  }

  /** The keys of the nodes of the sidebar's tree around a project (shared/project-tree.ts), the outermost first. */
  function nodesAround(project: Project, section: ProjectSection): string[] {
    const own = projects.projects.filter((p) => sectionIdOf(p, projects.sections) === section.id && !isSectionRoot(p, section))
    return ancestorKeys(nestProjects(own, section.path ?? null), projectKey(project.id))
  }

  /**
   * The chat in the sidebar, where the user sees it (opened from the quick open): what hides it gives way
   * (a filter it doesn't pass, its device folded, what `reveal` opens, „N weitere“ in SidebarProject
   * and SidebarFolder), then its row scrolls into view and flashes (Sidebar). Not with the sidebar
   * folded to its strip, nor for an archived chat, which only its archive lists.
   */
  function showInSidebar(meta: SessionMeta): void {
    if (!ui.sidebarShown || isChatWindow || meta.archived) return
    if (ui.sidebarFilter === 'live' && !isLive(sessions.runtime(meta.id))) ui.sidebarFilter = 'all'
    if (ui.sidebarTag !== null && !hasTag(meta.tags, ui.sidebarTag)) ui.sidebarTag = null
    // By time nothing is folded: the list only grows as far as the chat (SidebarRecent).
    if (ui.sidebarFilter !== 'recent') {
      if (device && ui.foldedDevices.has(device)) ui.toggleDevice(device)
      reveal(meta)
    }
    ui.sidebarReveal = { device, id: meta.id, at: Date.now() }
  }

  /** A new chat that goes on from where this one is now, this one staying as it is; the new one opens. */
  async function fork(id: string): Promise<SessionMeta | undefined> {
    const meta = await attempt(() => sessions.fork(id), 'Abzweigen ging nicht')
    if (!meta) return
    ui.view = 'chat'
    reveal(meta)
    return meta
  }

  /** What the agent said last goes to the clipboard, as Markdown. */
  async function copyLastAnswer(id: string): Promise<void> {
    const answer = await attempt(() => api.sessions.lastAnswer(id), 'Antwort ließ sich nicht lesen')
    if (answer === undefined) return
    if (answer === null) {
      toast('Noch keine Antwort', { description: 'In diesem Chat hat der Agent noch nichts gesagt.' })
      return
    }
    try {
      await navigator.clipboard.writeText(answer)
      toast('Letzte Antwort kopiert')
    } catch (error) {
      toastError(error, 'Konnte nicht kopiert werden')
    }
  }

  /** The chat as a Markdown file where the user picks. */
  async function exportMarkdown(id: string): Promise<void> {
    const path = await attempt(() => window.api.sessions.exportMarkdown(id), 'Export fehlgeschlagen')
    if (path) toast('Chat gespeichert', { description: path, action: { label: 'Zeigen', onClick: () => void window.api.app.showItem(path) } })
  }

  function pin(meta: SessionMeta, pinned = !meta.pinned): void {
    void attempt(() => sessions.update(meta.id, { pinned }), 'Ändern fehlgeschlagen')
  }

  /**
   * Into the archive at the end of the sidebar, for 8 s to be brought back from the toast; after that
   * its menus take it out again.
   */
  async function archive(meta: SessionMeta): Promise<void> {
    const done = await attempt(() => sessions.update(meta.id, { archived: true }).then(() => true), 'Archivieren fehlgeschlagen')
    if (!done) return
    toast(`„${meta.title}“ archiviert`, {
      description: 'Er steht unter „Archiv“ am Ende der Seitenleiste.',
      duration: UNDO_MS,
      action: { label: 'Rückgängig', onClick: () => void unarchive(meta) },
    })
  }

  /** Back in the sidebar, where it shows the chat (`showInSidebar`). */
  async function unarchive(meta: SessionMeta): Promise<void> {
    const done = await attempt(() => sessions.update(meta.id, { archived: false }).then(() => true), 'Zurückholen fehlgeschlagen')
    if (done) showInSidebar(sessions.get(meta.id) ?? { ...meta, archived: false })
  }

  /** Gone at once, for 8 s to be brought back (useChatRemoval). */
  async function remove(meta: SessionMeta): Promise<void> {
    // From a chat's own window the main window deletes it, where „Rückgängig“ outlives this window.
    if (isChatWindow && !device) {
      await useChatWindowsStore().toMain({ kind: 'remove', sessionId: meta.id })
      return
    }
    await removal.remove([meta])
  }

  /** While the agent works, ending its CLI cuts off its answer: only when the user says so. */
  async function cutOffOk(id: string, title: string, confirmText: string): Promise<boolean> {
    const status = sessions.runtime(id).status
    if (status !== 'running' && status !== 'waiting' && status !== 'starting') return true
    return ui.confirm({ title, description: 'Der Agent arbeitet gerade. Seine Antwort bricht dabei ab.', confirmText })
  }

  /**
   * Its CLI starts anew on the same conversation and takes up what changed since it started (Nexa's
   * tools, the prompts of the project). The chat says „… startet“ meanwhile: no toast of its own.
   */
  async function restart(meta: SessionMeta): Promise<void> {
    if (!(await cutOffOk(meta.id, 'Chat neu starten?', 'Neu starten'))) return
    await attempt(() => sessions.restart(meta.id), 'Chat ließ sich nicht neu starten')
  }

  /** Its CLI ends and the start page shows, with the chat's project; the chat goes on with its next prompt. */
  async function end(meta: SessionMeta): Promise<void> {
    if (!(await cutOffOk(meta.id, 'Chat beenden?', 'Beenden'))) return
    const done = await attempt(() => sessions.stop(meta.id).then(() => true), 'Chat ließ sich nicht beenden')
    if (!done) return
    if (sessions.activeId !== meta.id) return
    newChat(meta.projectId)
    // Its own window has nothing left to show; what is written goes back with it.
    if (isChatWindow) await useChatWindowsStore().closeOwn()
  }

  /** Into a window of its own, or that window to the front; from a chat's own window, back into the main window. */
  async function popOut(meta: SessionMeta): Promise<void> {
    const windows = useChatWindowsStore()
    if (device) return
    if (isChatWindow) await windows.dock()
    else await windows.popOut(meta.id)
  }

  /** The folder of its project in the file manager; another device's isn't here to open. */
  function openProjectFolder(meta: SessionMeta): void {
    const path = projects.get(meta.projectId)?.path
    if (device || !path) return
    void attempt(() => window.api.app.openPath(path), 'Ordner ließ sich nicht öffnen')
  }

  /**
   * After a change a CLI takes only at its start: the open chat's runs on as it was, so a toast offers
   * to start it anew. Without an open chat, or with its CLI not running, the next prompt takes it anyway.
   */
  function offerRestart(): void {
    const meta = ui.view === 'chat' ? sessions.active : null
    if (!meta || !sessions.runtime(meta.id).connected) return
    toast('Gilt ab dem nächsten Start der CLI', {
      // Several switches in a row: one toast. Long enough to finish with the settings and still find it.
      id: 'restart-offer',
      duration: 15_000,
      description: `Der offene Chat „${meta.title}“ läuft noch mit den bisherigen Einstellungen.`,
      action: { label: 'Chat neu starten', onClick: () => void restart(meta) },
    })
  }

  /**
   * An action of a chat's menus (lib/chat-menu.ts) the way both run it. What needs the chat on screen
   * (its search, its changes, its status …) is the header's own (ChatView); `move` is a submenu.
   */
  function runMenu(meta: SessionMeta, action: ChatAction): void {
    switch (action) {
      case 'rename':
        return void rename(meta)
      case 'pin':
        return pin(meta)
      case 'tags':
        ui.tagsRequest = { device, id: meta.id }
        return
      case 'fork':
        return void fork(meta.id)
      case 'window':
        return void popOut(meta)
      case 'folder':
        return openProjectFolder(meta)
      case 'archive':
        return void (meta.archived ? unarchive(meta) : archive(meta))
      case 'copy-answer':
        return void copyLastAnswer(meta.id)
      case 'export':
        return void exportMarkdown(meta.id)
      case 'restart':
        return void restart(meta)
      case 'end':
        return void end(meta)
      case 'delete':
        return void remove(meta)
      default:
        console.warn('[chat] menu action without a handler here', action)
    }
  }

  return {
    state,
    group,
    working,
    open,
    newChat,
    rename,
    move,
    moveElsewhere,
    reveal,
    showInSidebar,
    fork,
    copyLastAnswer,
    exportMarkdown,
    pin,
    archive,
    unarchive,
    remove,
    restart,
    end,
    popOut,
    offerRestart,
    runMenu,
  }
}
