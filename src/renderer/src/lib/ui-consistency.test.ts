import { describe, expect, it } from 'vitest'

/** What the components agree on and no type checks: tooltips, font sizes. */
const files = Object.entries(import.meta.glob<string>(['../**/*.vue'], { query: '?raw', import: 'default', eager: true })).map(([name, text]) => ({ name: name.slice(3), text }))
const own = files.filter((file) => !file.name.startsWith('components/ui/'))
const templateOf = (text: string) => text.slice(Math.max(0, text.indexOf('\n<template>')))
const TAG = /<([A-Za-z][\w-]*)\b((?:[^>"]|"[^"]*")*?)\/?>/g

describe('the components', () => {
  it('show a tooltip on every button that is only an icon', () => {
    const missing = own.flatMap(({ name, text }) => {
      const template = templateOf(text)
      return [...template.matchAll(TAG)].flatMap((tag) => {
        const [whole, element, attributes] = tag
        if (!['Button', 'button', 'InputGroupButton'].includes(element!) || !attributes!.includes('aria-label') || attributes!.includes('v-tooltip')) return []
        const start = tag.index + whole.length
        const body = template.slice(start, template.indexOf(`</${element}>`, start))
        const words = body.replace(/<!--[\s\S]*?-->/g, '').replace(/<(?:[^>"]|"[^"]*")*>/g, '').trim()
        // A picture says itself what it is; one inside a trigger has its tooltip or card there.
        const covered = /<(TooltipTrigger|HoverCardTrigger)[^>]*>\s*(<[A-Z]\w*Trigger[^>]*>\s*)?$/.test(template.slice(0, tag.index))
        return words || body.includes('<img') || covered ? [] : [`${name}: ${/:?aria-label="[^"]*"/.exec(attributes!)?.[0]}`]
      })
    })
    expect(missing).toEqual([])
  })

  it('use the app’s tooltip instead of the browser’s `title`', () => {
    const native = own.flatMap(({ name, text }) =>
      [...templateOf(text).matchAll(TAG)].filter(([, element, attributes]) => /^[a-z]/.test(element!) && element !== 'iframe' && /\s:?title="/.test(attributes!)).map(([, element]) => `${name}: <${element}>`),
    )
    expect(native).toEqual([])
  })

  it('take their font sizes from the theme (main.css)', () => {
    expect(files.flatMap(({ name, text }) => [...text.matchAll(/\btext-\[[\d.]+(?:rem|px|em)\]/g)].map(([size]) => `${name}: ${size}`))).toEqual([])
  })
})
