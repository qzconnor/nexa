/**
 * Helpers of the menus on a right-click into the chat: on a message (MessageMenu), on a step (ToolMenu);
 * and the actions of a chat's own two menus (`chatMenu`).
 */

import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CopyIcon,
  FileDownIcon,
  FolderInputIcon,
  FolderOpenIcon,
  GitForkIcon,
  InfoIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PowerIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  RotateCwIcon,
  SearchIcon,
  SquareArrowDownLeftIcon,
  SquareArrowOutUpRightIcon,
  SquareTerminalIcon,
  TagIcon,
  Trash2Icon,
} from '@lucide/vue'
import type { Component } from 'vue'
import { SHORTCUTS } from '@shared/shortcuts'
import type { FoundPath } from './text-paths'

/** A path such a menu offers (PathMenuItems). */
export interface ShownPath extends FoundPath {
  /** What is there; null where it couldn't be checked (a chat of another device) or is `gone`: only to copy. */
  kind: 'file' | 'dir' | null
  /** Checked and not there (any more): a `certain` path, such as a temp file deleted since. */
  gone: boolean
  /** For one that is gone, the nearest folder above it that is there. */
  nearest: string | null
  name: string
  /** Where it lies: relative in the chat's folder, under `~` in the home folder, else in full. */
  where: string
  /** Within the chat's folder: relative to it, to copy that way too. */
  relative: string | null
}

const integer = new Intl.NumberFormat('de')

/**
 * Text as a markdown quote for the composer: every line behind „> “, an empty line after it for the
 * words about it. Empty lines stay in the quote, so that it doesn't break into two.
 */
export function quoteMarkdown(text: string): string {
  const lines = text.trim().replace(/\r\n?/g, '\n').split('\n')
  return `${lines.map((line) => (line.trim() ? `> ${line}` : '>')).join('\n')}\n\n`
}

/** „1 Wort“, „1.234 Wörter“. */
export function wordsLabel(text: string): string {
  const trimmed = text.trim()
  const count = trimmed ? trimmed.split(/\s+/).length : 0
  return count === 1 ? '1 Wort' : `${integer.format(count)} Wörter`
}

/** A link worth copying from a message: to the web or an address, not one into the project's files. */
export function copyableLink(href: string | null | undefined): string | null {
  return href && /^(https?:|mailto:)/i.test(href) ? href : null
}

/**
 * What the right-click found: the text selected in the element it opened on (the whole selection, as
 * a copy would take it) and a link under the mouse. Read on the click itself, before the menu takes
 * the focus.
 */
export function readRightClick(event: MouseEvent): { selection: string; link: string | null } {
  const element = event.currentTarget as Element
  const selected = window.getSelection()
  const range = selected && !selected.isCollapsed && selected.rangeCount ? selected.getRangeAt(0) : null
  return {
    selection: range?.intersectsNode(element) ? selected!.toString().trim() : '',
    link: copyableLink((event.target as Element | null)?.closest?.('a[href]')?.getAttribute('href')),
  }
}

/** What a chat's menus offer: „Mehr“ in its header (ChatView) and its context menu in the sidebar (SidebarSession). */
export type ChatAction =
  | 'rename'
  | 'pin'
  | 'tags'
  | 'move'
  | 'fork'
  | 'window'
  | 'archive'
  | 'find'
  | 'copy-answer'
  | 'export'
  | 'changes'
  | 'open-folder'
  | 'start-commands'
  | 'status'
  | 'sync'
  | 'restart'
  | 'end'
  | 'delete'

export interface ChatMenuEntry {
  action: ChatAction
  label: string
  icon: Component
  shortcut?: string
  disabled?: boolean
  destructive?: boolean
}

export interface ChatMenuGroup {
  /** Over the group in the header's menu; the context menu, smaller, has only the lines between. */
  label: string
  entries: ChatMenuEntry[]
}

export interface ChatMenuState {
  /** The header has what only the chat on screen offers: its search, its changes, its project, its status. */
  where: 'header' | 'sidebar'
  pinned: boolean
  archived: boolean
  /** Another device's chat (Remote Control): no windows, files or folders of this one. */
  remote: boolean
  /** Its CLI works on it or waits for an answer: it can't be forked now. */
  working: boolean
  /** Its CLI runs: only then does the sidebar offer to start it anew or end it. */
  connected: boolean
  /**
   * The window it shows in: the main one (`main`), one of its own while the menu is elsewhere
   * (`elsewhere`), or the menu is in that window of its own (`own`).
   */
  window: 'main' | 'elsewhere' | 'own'
  hasProject: boolean
  /** The CLIs it can take in what was said outside Nexa from, by name; empty: none. */
  syncNames: string
  /** Its search can't run now (a file's changes cover the chat). */
  findOff?: boolean
  restarting?: boolean
}

const WINDOW_ENTRY: Record<ChatMenuState['window'], Pick<ChatMenuEntry, 'label' | 'icon'>> = {
  main: { label: 'In eigenem Fenster öffnen', icon: SquareArrowOutUpRightIcon },
  elsewhere: { label: 'Fenster des Chats zeigen', icon: SquareArrowOutUpRightIcon },
  own: { label: 'Zurück ins Hauptfenster', icon: SquareArrowDownLeftIcon },
}

/**
 * The actions of a chat in groups, for both of its menus: one list, so the same action has the same
 * name in either and neither lacks what the other has. Restarting and ending the CLI, from the
 * sidebar, only while it runs; what needs the chat on screen only in the header.
 */
export function chatMenu(state: ChatMenuState): ChatMenuGroup[] {
  const header = state.where === 'header'
  const local = !state.remote
  const entries = (...list: (ChatMenuEntry | false)[]) => list.filter((e): e is ChatMenuEntry => !!e)
  const groups: ChatMenuGroup[] = [
    {
      label: 'Chat',
      entries: entries(
        { action: 'rename', label: 'Umbenennen', icon: PencilIcon },
        { action: 'pin', label: state.pinned ? 'Lösen' : 'Anheften', icon: state.pinned ? PinOffIcon : PinIcon },
        { action: 'tags', label: 'Schlagwörter …', icon: TagIcon },
        // SessionMoveMenu, a submenu: it greys itself out while the chat works.
        { action: 'move', label: 'Verschieben nach', icon: FolderInputIcon },
        { action: 'fork', label: 'Abzweigen', icon: GitForkIcon, disabled: state.working },
        local && { action: 'window', ...WINDOW_ENTRY[state.window] },
        state.archived
          ? { action: 'archive', label: 'Aus dem Archiv holen', icon: ArchiveRestoreIcon }
          : { action: 'archive', label: 'Archivieren', icon: ArchiveIcon },
      ),
    },
    {
      label: 'Verlauf',
      entries: entries(
        header && { action: 'find', label: 'Im Chat suchen', icon: SearchIcon, shortcut: SHORTCUTS.find.keys, disabled: state.findOff },
        { action: 'copy-answer', label: 'Letzte Antwort kopieren', icon: CopyIcon },
        local && { action: 'export', label: 'Als Markdown speichern …', icon: FileDownIcon },
        header && { action: 'changes', label: 'Änderungen je Prompt …', icon: RotateCcwIcon },
      ),
    },
    {
      label: 'Projekt',
      entries: entries(
        header && local && state.hasProject && { action: 'open-folder', label: 'Projektordner öffnen', icon: FolderOpenIcon },
        header && local && state.hasProject && { action: 'start-commands', label: 'Startbefehle …', icon: SquareTerminalIcon },
      ),
    },
    {
      label: 'CLI',
      entries: entries(
        header && { action: 'status', label: 'Status', icon: InfoIcon },
        header && !!state.syncNames && { action: 'sync', label: `Mit ${state.syncNames} abgleichen`, icon: RefreshCwIcon, disabled: state.working },
        (header || state.connected) && { action: 'restart', label: 'Chat neu starten', icon: RotateCwIcon, disabled: state.restarting },
        (header || state.connected) && { action: 'end', label: 'Chat beenden', icon: PowerIcon },
      ),
    },
    { label: '', entries: [{ action: 'delete', label: 'Löschen', icon: Trash2Icon, destructive: true }] },
  ]
  return groups.filter((group) => group.entries.length)
}

/** The strings in a tool's input, however deep, for the paths in them; as many as are worth it. */
export function stringsIn(value: unknown, max = 200): string[] {
  const out: string[] = []
  const walk = (v: unknown, depth: number): void => {
    if (out.length >= max || depth > 6) return
    if (typeof v === 'string') out.push(v)
    else if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1))
    else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, depth + 1))
  }
  walk(value, 0)
  return out
}
