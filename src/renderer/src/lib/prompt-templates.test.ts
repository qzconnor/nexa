import { describe, expect, it } from 'vitest'
import { areTemplates, cleanTemplate, templateName } from '@shared/prompt-templates'
import { fillTemplate, nextPlaceholder, placeholdersOf, templateOf, templateOptions } from './prompt-templates'

const review = { name: 'review', text: 'Prüfe {{ Datei }} auf {{branch}}.\nAchte auf {{thema}}.' }

describe('fillTemplate', () => {
  it('fills what it knows and leaves the rest open', () => {
    expect(fillTemplate(review, '', { branch: 'main' })).toEqual({ text: 'Prüfe {{ Datei }} auf main.\nAchte auf {{thema}}.', open: ['datei', 'thema'] })
  })

  it('puts what follows the command into {{eingabe}}, else the first open one, else below', () => {
    expect(fillTemplate(review, ' a.ts ', { branch: 'main' })).toEqual({ text: 'Prüfe a.ts auf main.\nAchte auf {{thema}}.', open: ['thema'] })
    expect(fillTemplate({ text: '{{x}}: {{eingabe}}' }, 'ja', {})).toEqual({ text: '{{x}}: ja', open: ['x'] })
    expect(fillTemplate({ text: 'Schreib Tests.' }, 'nur für a.ts', {})).toEqual({ text: 'Schreib Tests.\n\nnur für a.ts', open: [] })
  })

  it('does not take placeholders in the clipboard for its own, nor $ for a pattern', () => {
    expect(fillTemplate({ text: 'Log: {{zwischenablage}}' }, '', { zwischenablage: '{{ user }} $& $1' })).toEqual({ text: 'Log: {{ user }} $& $1', open: [] })
  })

  it('leaves one open whose value is missing', () => {
    expect(fillTemplate({ text: 'Auf {{branch}}' }, '', { branch: '' }).open).toEqual(['branch'])
  })
})

describe('nextPlaceholder', () => {
  it('goes from one open placeholder to the next and starts over', () => {
    const text = 'a {{x}} b {{ y }} c {{fremd}}'
    const open = ['x', 'y']
    const first = nextPlaceholder(text, open, 0)!
    expect(text.slice(first.start, first.end)).toBe('{{x}}')
    expect(nextPlaceholder(text, open, first.end)?.name).toBe('y')
    expect(nextPlaceholder(text, open, 17)?.name).toBe('x')
    expect(nextPlaceholder('nichts {{fremd}}', open, 0)).toBeNull()
  })
})

describe('templates as commands', () => {
  it('finds the template a prompt calls', () => {
    expect(templateOf('/Review a.ts\nb.ts', [review])).toEqual({ template: review, args: 'a.ts\nb.ts' })
    expect(templateOf('/reviewer', [review])).toBeNull()
    expect(templateOf('bitte /review', [review])).toBeNull()
  })

  it('lists them with what they ask for', () => {
    expect(templateOptions([review])[0]).toMatchObject({ name: 'review', insert: '/review', argumentHint: '<datei> <thema>', kind: 'template' })
    expect(placeholdersOf('{{a}} {{A}} {{ b }}')).toEqual(['a', 'b'])
  })
})

describe('kept templates', () => {
  it('makes a command of any name', () => {
    expect(templateName(' /Code prüfen! ')).toBe('code-prüfen')
    expect(templateName('!!')).toBe('')
  })

  it('refuses what is none', () => {
    expect(cleanTemplate({ name: 'a b', text: 'x' })).toBeNull()
    expect(cleanTemplate({ name: 'a', text: ' ' })).toBeNull()
    expect(cleanTemplate({ name: 'a', text: 'x', description: ' ', extra: 1 })).toEqual({ name: 'a', text: 'x' })
    expect(areTemplates([review])).toBe(true)
    expect(areTemplates([review, review])).toBe(false)
    expect(areTemplates(['x'])).toBe(false)
  })
})
