import { describe, expect, it } from 'vitest'
import { formatMarkdown, type MarkdownFormat } from './markdown-format'

/** Runs a format on text whose selection is marked `⟨…⟩` (a cursor: `⟨⟩`); gives the result marked the same way. */
function run(marked: string, format: MarkdownFormat): string {
  const start = marked.indexOf('⟨')
  const end = marked.indexOf('⟩') - 1
  const value = marked.replace('⟨', '').replace('⟩', '')
  const edit = formatMarkdown(value, start, end, format)
  const next = value.slice(0, edit.start) + edit.text + value.slice(edit.end)
  const [from, to] = edit.selection
  return `${next.slice(0, from)}⟨${next.slice(from, to)}⟩${next.slice(to)}`
}

describe('formatMarkdown: inline', () => {
  it('wraps the selection and keeps it selected', () => {
    expect(run('ein ⟨Wort⟩ hier', 'bold')).toBe('ein **⟨Wort⟩** hier')
    expect(run('ein ⟨Wort⟩ hier', 'italic')).toBe('ein _⟨Wort⟩_ hier')
    expect(run('ein ⟨Wort⟩ hier', 'strike')).toBe('ein ~~⟨Wort⟩~~ hier')
    expect(run('ein ⟨Wort⟩ hier', 'code')).toBe('ein `⟨Wort⟩` hier')
  })

  it('leaves the spaces at the edges outside', () => {
    expect(run('ein ⟨Wort ⟩hier', 'bold')).toBe('ein **⟨Wort⟩** hier')
  })

  it('takes the format off again, selected with or without its markers', () => {
    expect(run('ein **⟨Wort⟩** hier', 'bold')).toBe('ein ⟨Wort⟩ hier')
    expect(run('ein ⟨**Wort**⟩ hier', 'bold')).toBe('ein ⟨Wort⟩ hier')
  })

  it('puts the cursor between an empty pair, and takes the pair off on a second click', () => {
    expect(run('ein ⟨⟩', 'bold')).toBe('ein **⟨⟩**')
    expect(run('ein **⟨⟩**', 'bold')).toBe('ein ⟨⟩')
  })

  it('keeps bold apart from italic', () => {
    expect(run('ein **⟨Wort⟩** hier', 'italic')).toBe('ein **_⟨Wort⟩_** hier')
  })

  it('makes code over several lines a block', () => {
    expect(run('⟨a\nb⟩', 'code')).toBe('```\n⟨a\nb⟩\n```')
  })
})

describe('formatMarkdown: code block', () => {
  it('puts the fences on lines of their own', () => {
    expect(run('Text ⟨code⟩ mehr', 'codeBlock')).toBe('Text \n```\n⟨code⟩\n```\n mehr')
  })

  it('keeps the line break of whole selected lines after the fence', () => {
    expect(run('⟨eins\nzwei\n⟩drei', 'codeBlock')).toBe('```\n⟨eins\nzwei⟩\n```\ndrei')
  })

  it('opens an empty block with the cursor inside', () => {
    expect(run('⟨⟩', 'codeBlock')).toBe('```\n⟨⟩\n```')
  })

  it('takes the fences off a selected block', () => {
    expect(run('⟨```ts\nconst a = 1\n```⟩', 'codeBlock')).toBe('⟨const a = 1⟩')
  })
})

describe('formatMarkdown: link', () => {
  it('links the words and selects the address to type', () => {
    expect(run('siehe ⟨Doku⟩', 'link')).toBe('siehe [Doku](⟨url⟩)')
  })

  it('takes a selected address as where it leads', () => {
    expect(run('⟨https://nexa.app⟩', 'link')).toBe('[⟨⟩](https://nexa.app)')
  })

  it('selects the address without a selection', () => {
    expect(run('⟨⟩', 'link')).toBe('[](⟨url⟩)')
  })
})

describe('formatMarkdown: lines', () => {
  it('quotes every line the selection touches, empty ones included', () => {
    expect(run('ei⟨ns\n\nzw⟩ei', 'quote')).toBe('⟨> eins\n>\n> zwei⟩')
  })

  it('takes the quote off again', () => {
    expect(run('⟨> eins\n>\n> zwei⟩', 'quote')).toBe('⟨eins\n\nzwei⟩')
  })

  it('keeps the cursor at its place in the line', () => {
    expect(run('ein⟨⟩s', 'list')).toBe('- ein⟨⟩s')
    expect(run('- ein⟨⟩s', 'list')).toBe('ein⟨⟩s')
  })

  it('gives an empty line its mark to write behind', () => {
    expect(run('⟨⟩', 'quote')).toBe('> ⟨⟩')
    expect(run('a\n⟨⟩', 'orderedList')).toBe('a\n1. ⟨⟩')
  })

  it('numbers the lines with words, skipping empty ones', () => {
    expect(run('⟨eins\n\nzwei⟩', 'orderedList')).toBe('⟨1. eins\n\n2. zwei⟩')
  })

  it('does not take the line the selection ends at the start of', () => {
    expect(run('⟨eins\n⟩zwei', 'list')).toBe('⟨- eins⟩\nzwei')
  })
})
