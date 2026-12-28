import { describe, expect, it } from 'vitest'
import { clampSidebarWidth, maxSidebarWidth, parseSidebarWidth } from './sidebar-width'

describe('sidebar width', () => {
  it('stays between its least and most', () => {
    expect(clampSidebarWidth(50, 1920)).toBe(200)
    expect(clampSidebarWidth(301.4, 1920)).toBe(301)
    expect(clampSidebarWidth(900, 1920)).toBe(480)
  })

  it('leaves a narrow window to the page', () => {
    expect(maxSidebarWidth(800)).toBe(360)
    expect(maxSidebarWidth(300)).toBe(200)
  })

  it('takes only a width it could have stored', () => {
    expect(parseSidebarWidth('320')).toBe(320)
    for (const raw of ['', 'breit', '20', '9000']) expect(parseSidebarWidth(raw)).toBeNull()
  })
})
