import { session, type BrowserWindow, type ContextMenuParams } from 'electron'
import { EDIT_ACTIONS, EditMenuEvent, EditMenuInvoke, type EditAction, type EditMenuRequest } from '@shared/edit-menu'
import { handle } from '../ipc'

/**
 * The right click into the app's text fields or onto selected text: what Chromium tells of it goes
 * to the window, which shows its own menu (EditMenu.vue, shared/edit-menu.ts). Where the page shows a
 * menu of its own (sidebar, file tree), it prevents the default and Chromium tells nothing.
 */

export type EditMenuParams = Pick<ContextMenuParams, 'isEditable' | 'editFlags' | 'selectionText' | 'misspelledWord'>

/** What the window needs of a right click; null where it shows nothing (no field, nothing selected). */
export function editMenuRequest(params: EditMenuParams): EditMenuRequest | null {
  if (!params.isEditable && !params.selectionText.trim()) return null
  const { canUndo, canRedo, canCut, canCopy, canPaste, canSelectAll } = params.editFlags
  return {
    isEditable: params.isEditable,
    misspelledWord: params.isEditable ? (params.misspelledWord ?? '') : '',
    selectionText: params.selectionText,
    editFlags: { canUndo, canRedo, canCut, canCopy, canPaste, canSelectAll },
  }
}

/** The menu for every right click in an app window (the browser's views have their own, browser-guests.ts). */
export function attachEditMenu(win: BrowserWindow): void {
  const contents = win.webContents
  contents.on('context-menu', (_event, params) => {
    const request = editMenuRequest(params)
    if (request) contents.send(EditMenuEvent.open, request)
  })
}

export function isEditAction(value: unknown): value is EditAction {
  return typeof value === 'string' && (EDIT_ACTIONS as readonly string[]).includes(value)
}

/**
 * What the menu's entries do in the focused field, done by the window's own contents: pasting is
 * only allowed there, and undo keeps the field's own history.
 */
export function registerEditMenuIpc(): void {
  // Nexa checks spelling itself (main/spellcheck); Chromium's own checker has nothing to do in the
  // app's session (the browser beside the chat has a session of its own).
  session.defaultSession.setSpellCheckerEnabled(false)
  handle(EditMenuInvoke.run, (event, action: unknown) => {
    if (!isEditAction(action)) throw new Error('Unbekannte Aktion.')
    event.sender?.[action]()
  })
}
