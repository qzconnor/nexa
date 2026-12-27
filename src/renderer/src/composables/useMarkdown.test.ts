import { describe, expect, it } from 'vitest'
import { linkedFile, useMarkdown, useMarkdownStream } from './useMarkdown'

describe('useMarkdown links', () => {
  const { render } = useMarkdown()

  it('keeps file links as links, as the CLIs write them for files they made', () => {
    const html = render('Siehe [walkthrough.md](file:///C:/Users/ada/.gemini/antigravity-cli/brain/4c75/walkthrough.md).')
    expect(html).toContain('<a href="file:///C:/Users/ada/.gemini/antigravity-cli/brain/4c75/walkthrough.md"')
    expect(html).toContain('>walkthrough.md</a>')
  })

  it('still drops script links', () => {
    expect(render('[x](javascript:alert(1))')).not.toContain('<a ')
    expect(render('[x](vbscript:msgbox)')).not.toContain('<a ')
  })
})

describe('useMarkdown chat references', () => {
  const { render } = useMarkdown(true)
  const chats = {
    resolve: (name: string) => (name.toLowerCase() === 'nexa-server' ? 'c1' : name === 'Code Review' ? 'c2' : null),
    has: (id: string) => id === 'c1' || id === 'c2',
  }

  it('marks the chats a prompt names with #', () => {
    const html = render('Frag #Nexa-Server und #"Code Review", nicht #Sonst.', { chats })
    expect(html).toContain('<span class="chat-ref" data-chat="c1" role="link" tabindex="0">#Nexa-Server</span>')
    expect(html).toContain('<span class="chat-ref" data-chat="c2" role="link" tabindex="0">#&quot;Code Review&quot;</span>,')
    expect(html).toContain('nicht #Sonst.')
  })

  it('leaves # alone without chats, in code and in headings', () => {
    expect(render('Frag #Nexa-Server')).not.toContain('chat-ref')
    expect(render('`#Nexa-Server`', { chats })).not.toContain('chat-ref')
    expect(render('# Nexa-Server', { chats })).toContain('<h1>Nexa-Server</h1>')
  })

  it("marks an agent's link to a chat by its id, with # in front", () => {
    expect(render('Siehe [Code Review](nexa-chat:c2) und [#Nexa](nexa-chat://c1).', { chats })).toBe(
      '<p>Siehe <span class="chat-ref" data-chat="c2" role="link" tabindex="0" data-hash>Code Review</span> und ' +
        '<span class="chat-ref" data-chat="c1" role="link" tabindex="0">#Nexa</span>.</p>\n',
    )
  })

  it('keeps only the text of a link to a chat that is gone, or without chats', () => {
    expect(render('Siehe [Alt](nexa-chat:weg) und [Web](https://example.com).', { chats })).toBe(
      '<p>Siehe Alt und <a href="https://example.com" target="_blank" rel="noopener noreferrer">Web</a>.</p>\n',
    )
    expect(render('Siehe [Code Review](nexa-chat:c2).')).toBe('<p>Siehe Code Review.</p>\n')
  })
})

describe('linkedFile', () => {
  it('reads file URLs and absolute paths', () => {
    expect(linkedFile('file:///C:/Users/ada/notes%20neu.md')).toBe('C:/Users/ada/notes neu.md')
    expect(linkedFile('file:///home/ada/a.ts#L12')).toBe('/home/ada/a.ts')
    expect(linkedFile('C:\\src\\a.ts')).toBe('C:\\src\\a.ts')
    expect(linkedFile('/home/ada/a.ts')).toBe('/home/ada/a.ts')
  })

  it('takes nothing else', () => {
    expect(linkedFile('src/a.ts')).toBeNull()
    expect(linkedFile('https://example.com/a')).toBeNull()
    expect(linkedFile('mailto:ada@example.com')).toBeNull()
  })

  it('never opens a share on another computer', () => {
    expect(linkedFile('//server/share/a.md')).toBeNull()
    expect(linkedFile('file:////server/share/a.md')).toBeNull()
    expect(linkedFile('file://server/share/a.md')).toBeNull()
  })

  it('keeps a path whose escapes are broken as written', () => {
    expect(linkedFile('file:///C:/a%E0.md')).toBe('C:/a%E0.md')
  })
})

describe('useMarkdownStream', () => {
  const DOC = [
    '# Titel',
    'Ein Absatz mit **fett**, `code` und\neiner zweiten Zeile.',
    '- eins\n- zwei\n\n  mit Absatz\n- drei',
    '1. a\n\n2. b\n\n   ```zz\n   x\n\n   y\n   ```\n\n10. c',
    'Setext\n---',
    '> Zitat\nfaul weiter\n\n> noch eins',
    '```zz\nconst a = 1\n\n# kein Titel\n```',
    'Text davor\n| A | B |\n|---|---|\n| 1 | 2 |',
    '    eingerückt\n\n    weiter',
    '***',
    '[ref]: https://example.com\n\nEin [Link][ref] und https://nexa.example/x.',
    '* anders\n* weiter',
    '~~~\noffen',
  ].join('\n\n')

  it.each([
    ['\\n', DOC],
    ['\\r\\n', DOC.replace(/\n/g, '\r\n')],
  ])('gives at every point what rendering the whole text gives (%s)', (_name, doc) => {
    const { render } = useMarkdown(false, false)
    const { update } = useMarkdownStream()
    for (let end = 0; end <= doc.length; end++) {
      const text = doc.slice(0, end)
      expect(update(text).join('')).toBe(render(text))
    }
    expect(useMarkdownStream().blocks(doc).join('')).toBe(render(doc))
  })

  it('keeps the blocks that are through, and starts over for another text', () => {
    const { update } = useMarkdownStream()
    const before = update('eins\n\nzwei\n\ndrei\n\nvier')
    const after = update('eins\n\nzwei\n\ndrei\n\nvier und mehr\n\nfünf')
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3))
    expect(after).toHaveLength(5)
    expect(update('anders')).toEqual(['<p>anders</p>\n'])
    expect(update('')).toEqual([])
  })
})
