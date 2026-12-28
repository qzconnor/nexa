import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIN_TEAM_WIDTH, useTeamPanelsStore } from './team-panels'

let stored: Map<string, string>

beforeEach(() => {
  stored = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  })
  setActivePinia(createPinia())
})
afterEach(() => vi.unstubAllGlobals())

describe('the team panel beside a chat', () => {
  it('opens by itself for the first helper only, and stays closed once closed', () => {
    const panels = useTeamPanelsStore()
    panels.helpersShown('s1')
    expect(panels.isOpen('s1')).toBe(true)
    expect(panels.isOpen('s2')).toBe(false)
    panels.toggle('s1')
    panels.helpersShown('s1')
    expect(panels.isOpen('s1')).toBe(false)

    setActivePinia(createPinia())
    const next = useTeamPanelsStore()
    next.helpersShown('s1')
    expect(next.isOpen('s1')).toBe(false)
  })

  it('keeps what is open and the width for the next start, and survives broken storage', () => {
    const panels = useTeamPanelsStore()
    panels.setOpen('s1', true)
    panels.setWidth(10)
    panels.saveWidth()
    setActivePinia(createPinia())
    expect(useTeamPanelsStore().isOpen('s1')).toBe(true)
    expect(useTeamPanelsStore().width).toBe(MIN_TEAM_WIDTH)
    stored.set('nexa.team-open', '{')
    setActivePinia(createPinia())
    expect(useTeamPanelsStore().isOpen('s1')).toBe(false)
  })
})
