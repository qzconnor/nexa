import { describe, expect, it, vi } from 'vitest'
import { editMenuRequest, isEditAction } from './edit-menu'

vi.mock('electron', () => ({ session: { defaultSession: {} }, ipcMain: { handle: vi.fn() } }))
vi.mock('../ipc', () => ({ handle: vi.fn() }))

const FLAGS = { canUndo: true, canRedo: false, canCut: true, canCopy: true, canPaste: true, canSelectAll: true, canDelete: true, canEditRichly: false }

describe('editMenuRequest', () => {
  it('passes on the misspelled word and what the field can do', () => {
    expect(editMenuRequest({ isEditable: true, editFlags: FLAGS, selectionText: 'Tset', misspelledWord: 'Tset' })).toEqual({
      isEditable: true,
      misspelledWord: 'Tset',
      selectionText: 'Tset',
      editFlags: { canUndo: true, canRedo: false, canCut: true, canCopy: true, canPaste: true, canSelectAll: true },
    })
  })

  it('shows a menu for text selected outside a field, and none for a click elsewhere', () => {
    expect(editMenuRequest({ isEditable: false, editFlags: FLAGS, selectionText: 'eine Antwort', misspelledWord: '' })).toMatchObject({ isEditable: false, selectionText: 'eine Antwort' })
    expect(editMenuRequest({ isEditable: false, editFlags: FLAGS, selectionText: '  ', misspelledWord: '' })).toBeNull()
  })
})

describe('isEditAction', () => {
  it('takes only what a text field does', () => {
    expect(isEditAction('paste')).toBe(true)
    expect(isEditAction('selectAll')).toBe(true)
    expect(isEditAction('reload')).toBe(false)
    expect(isEditAction(undefined)).toBe(false)
  })
})
