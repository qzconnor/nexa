import { describe, expect, it } from 'vitest'
import { foldPrompt } from './prompt-fold'

const log = Array.from({ length: 40 }, (_, i) => `[${i}] error at line ${i}`).join('\n')

describe('foldPrompt', () => {
  it('leaves a short prompt whole', () => {
    expect(foldPrompt('Bau das um')).toBeNull()
    expect(foldPrompt('eins\nzwei\n\ndrei')).toBeNull()
  })

  it('keeps the question in sight, before or after what was pasted', () => {
    expect(foldPrompt(`Was ist hier los?\n\n${log}`)).toEqual({ before: 'Was ist hier los?', long: log, after: '', lines: 40 })
    expect(foldPrompt(`Was ist hier los?\n${log}`)).toMatchObject({ before: 'Was ist hier los?', long: log })
    expect(foldPrompt(`Hier das Log\n\n${log}\n\nWas ist hier los?`)).toMatchObject({ before: 'Hier das Log', long: log, after: 'Was ist hier los?' })
  })

  it('does not cut a code block apart', () => {
    const block = `\`\`\`ts\n${log}\n\nconst a = 1\n\`\`\``
    expect(foldPrompt(`Sieh dir das an\n\n${block}`)).toMatchObject({ before: 'Sieh dir das an', long: block, after: '' })
    expect(foldPrompt(`${block}\nWarum?`)).toMatchObject({ before: '', long: block, after: 'Warum?' })
  })

  it('folds a single long paragraph and loses no text', () => {
    const words = 'wort '.repeat(500).trim()
    expect(foldPrompt(words)).toEqual({ before: '', long: words, after: '', lines: 1 })
    const parts = foldPrompt(Array.from({ length: 12 }, (_, i) => `Absatz ${i}`).join('\n\n'))!
    expect([parts.before, parts.long, parts.after].join('\n\n')).toBe(Array.from({ length: 12 }, (_, i) => `Absatz ${i}`).join('\n\n'))
  })
})
