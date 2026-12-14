/**
 * The menu of a right click into a text field or onto selected text (EditMenu.vue), in the app's own
 * look instead of the system's: suggestions for a misspelled word, adding it to the dictionary or
 * ignoring it, Markdown for the composer, and what a text field does. Chromium tells the main
 * process what was clicked (`context-menu`), which passes it on to the window
 * (main/window/edit-menu.ts). Where a page shows a menu of its own (sidebar, file tree, messages), it
 * prevents the default and this one stays away.
 */

/** What a text field does, run by the main process on the focused field (paste needs it). */
export const EDIT_ACTIONS = ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'] as const
export type EditAction = (typeof EDIT_ACTIONS)[number]

/** What Chromium tells of the right click. */
export interface EditMenuRequest {
  isEditable: boolean
  /** The misspelled word under the mouse, selected by Chromium; empty when there is none. */
  misspelledWord: string
  selectionText: string
  editFlags: { canUndo: boolean; canRedo: boolean; canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean }
}

export const EditMenuInvoke = {
  run: 'edit-menu:run',
} as const

export const EditMenuEvent = {
  open: 'edit-menu:open',
} as const

export interface EditMenuApi {
  onOpen(cb: (request: EditMenuRequest) => void): () => void
  run(action: EditAction): Promise<void>
}
