import { beforeEach, describe, expect, it, vi } from 'vitest'
import { keepLook, restoreLook } from './start-look'

let stored: Record<string, string> = {}
vi.stubGlobal('localStorage', {
  getItem: (key: string) => stored[key] ?? null,
  setItem: (key: string, value: string) => (stored[key] = value),
})

function page(style = '', dataset: Record<string, string> = {}) {
  const classes = new Set(['dark'])
  const classList = { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) }
  return { classes, root: { style: { cssText: style }, dataset, classList } as unknown as HTMLElement }
}

beforeEach(() => (stored = {}))

describe('start look', () => {
  it('shows the next start as the window looked last', () => {
    keepLook({ symbolColor: '#111', dark: false }, page('--background: #fff;', { theme: 'paper', chatWidth: 'wide' }).root)
    const next = page()
    expect(restoreLook(next.root)).toEqual({ symbolColor: '#111', dark: false })
    expect(next.root.style.cssText).toBe('--background: #fff;')
    expect(next.root.dataset).toEqual({ theme: 'paper', chatWidth: 'wide' })
    expect(next.classes.has('dark')).toBe(false)
  })

  it('leaves the page alone without a look, or with one it can not read', () => {
    for (const raw of [undefined, '{', 'null', '[]', '{"style":"--background: #fff;","dark":true}']) {
      stored = raw === undefined ? {} : { 'nexa.startLook': raw }
      const { root } = page('kept')
      expect(restoreLook(root)).toBeNull()
      expect(root.style.cssText).toBe('kept')
    }
  })
})
