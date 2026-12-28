import { describe, expect, it } from 'vitest'
import { fitPanels, fitTeam, MIN_CHAT_WIDTH } from './panel-fit'

const chat = (area: number, fit: ReturnType<typeof fitPanels>) => area - fit.tree - (fit.stacked ? fit.browser : fit.terminal + fit.browser)

describe('fitTeam', () => {
  it('keeps the width while there is room, and gives way to the chat and another panel', () => {
    expect(fitTeam(1800, 340, true)).toBe(340)
    expect(fitTeam(MIN_CHAT_WIDTH + 300, 340, false)).toBe(300)
    expect(fitTeam(0, 340, false)).toBe(340)
  })

  it('leaves the chat its room from the smallest main window up, also with a panel beside it', () => {
    for (let area = 700; area < 2400; area += 7) {
      expect(area - fitTeam(area, 900, false)).toBeGreaterThanOrEqual(MIN_CHAT_WIDTH)
      const inner = area - fitTeam(area, 900, true)
      const fit = fitPanels(inner, { tree: 0, terminal: 560, browser: 0 })
      expect(inner - fit.terminal).toBeGreaterThanOrEqual(Math.min(MIN_CHAT_WIDTH, inner * 0.5))
      expect(fit.terminal).toBeGreaterThan(200)
    }
  })
})

describe('fitPanels', () => {
  it('leaves the widths alone while there is room', () => {
    expect(fitPanels(1800, { tree: 260, terminal: 560, browser: 560 })).toEqual({ tree: 260, terminal: 560, browser: 560, stacked: false })
  })

  it('shrinks both panels in proportion so the chat keeps its room', () => {
    const fit = fitPanels(1300, { tree: 0, terminal: 500, browser: 700 })
    expect(fit.stacked).toBe(false)
    expect(fit.terminal + fit.browser).toBe(1300 - MIN_CHAT_WIDTH)
    expect(fit.browser).toBeGreaterThan(fit.terminal)
    expect(fit.terminal).toBeGreaterThanOrEqual(320)
  })

  it('stacks them when they do not fit side by side', () => {
    const fit = fitPanels(900, { tree: 0, terminal: 560, browser: 560 })
    expect(fit).toMatchObject({ stacked: true, terminal: 540, browser: 540 })
  })

  it('never takes the chat below its room from the smallest main window up', () => {
    for (let area = 700; area < 2400; area += 7) {
      for (const terminal of [0, 320, 900]) {
        for (const browser of [0, 320, 1200]) {
          expect(chat(area, fitPanels(area, { tree: 0, terminal, browser }))).toBeGreaterThanOrEqual(MIN_CHAT_WIDTH)
        }
      }
    }
    for (let area = 860; area < 2400; area += 7) expect(chat(area, fitPanels(area, { tree: 500, terminal: 600, browser: 600 }))).toBeGreaterThanOrEqual(MIN_CHAT_WIDTH)
  })

  it('splits an area too narrow for both, and keeps the widths before it is measured', () => {
    expect(fitPanels(440, { tree: 0, terminal: 560, browser: 0 }).terminal).toBe(198)
    expect(fitPanels(0, { tree: 0, terminal: 560, browser: 560 }).stacked).toBe(false)
  })
})
