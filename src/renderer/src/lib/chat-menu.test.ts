import { describe, expect, it } from 'vitest'
import { copyableLink, quoteMarkdown, stringsIn, wordsLabel } from './chat-menu'

describe('stringsIn', () => {
  it('collects the strings of an input, however deep', () => {
    expect(stringsIn({ file_path: 'C:/a.ts', edits: [{ old: 'x', n: 1 }], flag: true })).toEqual(['C:/a.ts', 'x'])
  })

  it('stops at the most it takes', () => {
    expect(stringsIn(['a', 'b', 'c'], 2)).toEqual(['a', 'b'])
  })
})

describe('quoteMarkdown', () => {
  it('quotes every line and leaves an empty line to write on', () => {
    expect(quoteMarkdown('eins\nzwei')).toBe('> eins\n> zwei\n\n')
  })

  it('keeps empty lines inside the quote', () => {
    expect(quoteMarkdown('eins\n\nzwei')).toBe('> eins\n>\n> zwei\n\n')
  })

  it('trims the text and takes Windows line ends', () => {
    expect(quoteMarkdown('\n  eins\r\nzwei  \n')).toBe('> eins\n> zwei\n\n')
  })
})

describe('wordsLabel', () => {
  it('counts words across lines and spaces', () => {
    expect(wordsLabel('eins  zwei\ndrei')).toBe('3 Wörter')
  })

  it('says one word in the singular', () => {
    expect(wordsLabel(' Hallo ')).toBe('1 Wort')
  })

  it('groups thousands', () => {
    expect(wordsLabel(Array(1234).fill('a').join(' '))).toBe('1.234 Wörter')
  })

  it('counts none in an empty text', () => {
    expect(wordsLabel('  ')).toBe('0 Wörter')
  })
})

describe('copyableLink', () => {
  it('takes links to the web and addresses', () => {
    expect(copyableLink('https://example.com/a')).toBe('https://example.com/a')
    expect(copyableLink('mailto:a@example.com')).toBe('mailto:a@example.com')
  })

  it('leaves out links into files and anchors', () => {
    expect(copyableLink('src/main/index.ts')).toBeNull()
    expect(copyableLink('#top')).toBeNull()
    expect(copyableLink(null)).toBeNull()
  })
})
