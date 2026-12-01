import { describe, expect, it } from 'vitest'
import { linkedFile, useMarkdown } from './useMarkdown'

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
  const chatRef = (name: string) => (name.toLowerCase() === 'nexa-server' ? 'c1' : name === 'Code Review' ? 'c2' : null)

  it('marks the chats a prompt names with #', () => {
    const html = render('Frag #Nexa-Server und #"Code Review", nicht #Sonst.', { chatRef })
    expect(html).toContain('<span class="chat-ref" data-chat="c1" role="link" tabindex="0">#Nexa-Server</span>')
    expect(html).toContain('<span class="chat-ref" data-chat="c2" role="link" tabindex="0">#&quot;Code Review&quot;</span>,')
    expect(html).toContain('nicht #Sonst.')
  })

  it('leaves # alone without chats, in code and in headings', () => {
    expect(render('Frag #Nexa-Server')).not.toContain('chat-ref')
    expect(render('`#Nexa-Server`', { chatRef })).not.toContain('chat-ref')
    expect(render('# Nexa-Server', { chatRef })).toContain('<h1>Nexa-Server</h1>')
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
