import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_OPEN_CHATS, useFilePanelsStore } from './file-panels'

/** The file panel beside each chat, open or not by itself. */

const KEY = 'nexa.file-tree-open'
let stored: Map<string, string>
const saved = () => JSON.parse(stored.get(KEY) ?? '[]') as string[]

beforeEach(() => {
  stored = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  })
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the file panel beside a chat', () => {
  it('opens in one chat and stays closed in the others, as the terminal', () => {
    const panels = useFilePanelsStore()
    panels.toggle('s1')
    expect(panels.isOpen('s1')).toBe(true)
    expect(panels.isOpen('s2')).toBe(false)
    panels.toggle('s2')
    panels.setOpen('s1', false)
    expect(panels.isOpen('s1')).toBe(false)
    expect(panels.isOpen('s2')).toBe(true)
    expect(panels.isOpen(null)).toBe(false)
  })

  it('stays open for the next start, with what a chat window changed meanwhile', () => {
    const panels = useFilePanelsStore()
    panels.setOpen('s1', true)
    // A chat's own window opens its panel: this window's set doesn't know.
    stored.set(KEY, JSON.stringify([...saved(), 's3']))
    panels.setOpen('s2', true)
    expect(saved()).toEqual(['s1', 's3', 's2'])
    panels.setOpen('s1', false)
    expect(saved()).toEqual(['s3', 's2'])

    setActivePinia(createPinia())
    const next = useFilePanelsStore()
    expect(['s1', 's2', 's3'].map((id) => next.isOpen(id))).toEqual([false, true, true])
  })

  it('remembers only the chats opened last', () => {
    const panels = useFilePanelsStore()
    for (let i = 0; i < MAX_OPEN_CHATS + 5; i++) panels.setOpen(`c${i}`, true)
    expect(saved()).toHaveLength(MAX_OPEN_CHATS)
    expect(saved()[0]).toBe('c5')
  })

  it('starts closed everywhere from a saved value that is not a list', () => {
    stored.set(KEY, '{"open":true}')
    expect(useFilePanelsStore().isOpen('open')).toBe(false)
  })
})
