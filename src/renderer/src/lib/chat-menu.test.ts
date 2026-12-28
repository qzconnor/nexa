import { describe, expect, it } from 'vitest'
import { chatMenu, copyableLink, quoteMarkdown, stringsIn, wordsLabel, type ChatAction, type ChatMenuGroup, type ChatMenuState } from './chat-menu'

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

describe('chatMenu', () => {
  const state: ChatMenuState = {
    where: 'header',
    pinned: false,
    archived: false,
    remote: false,
    working: false,
    connected: false,
    window: 'main',
    syncNames: '',
  }
  const actions = (groups: ChatMenuGroup[]) => groups.map((g) => g.entries.map((e) => e.action))
  const entry = (groups: ChatMenuGroup[], action: ChatAction) => groups.flatMap((g) => g.entries).find((e) => e.action === action)

  it('gives the header only what its buttons and keys don’t do, the sidebar what it needs without the chat', () => {
    const header = chatMenu(state)
    const sidebar = chatMenu({ ...state, where: 'sidebar' })
    expect(actions(header)).toEqual([['pin', 'tags', 'move', 'fork', 'archive'], ['changes', 'export'], ['status', 'end'], ['delete']])
    expect(actions(sidebar)).toEqual([['rename', 'pin', 'tags', 'move', 'fork', 'window', 'folder', 'archive'], ['copy-answer', 'export'], ['delete']])
    // The same action has the same name in both.
    for (const e of sidebar.flatMap((g) => g.entries)) {
      const there = entry(header, e.action)
      if (there) expect(there.label).toBe(e.label)
    }
  })

  it('offers restarting and ending in the sidebar while the CLI runs', () => {
    expect(actions(chatMenu({ ...state, where: 'sidebar', connected: true }))[2]).toEqual(['restart', 'end'])
  })

  it('says what pinning, archiving and the window do now', () => {
    const groups = chatMenu({ ...state, where: 'sidebar', pinned: true, archived: true, window: 'own' })
    expect(entry(groups, 'pin')?.label).toBe('Lösen')
    expect(entry(groups, 'archive')?.label).toBe('Aus dem Archiv holen')
    expect(entry(groups, 'window')?.label).toBe('Zurück ins Hauptfenster')
    expect(entry(chatMenu({ ...state, where: 'sidebar', window: 'elsewhere' }), 'window')?.label).toBe('Fenster des Chats zeigen')
  })

  it('leaves out what works on this device’s files and windows for another device’s chat', () => {
    const groups = chatMenu({ ...state, remote: true, syncNames: 'Claude Code' })
    const all = actions(groups).flat()
    for (const action of ['window', 'export'] as const) expect(all).not.toContain(action)
    const sidebar = actions(chatMenu({ ...state, where: 'sidebar', remote: true })).flat()
    for (const action of ['window', 'folder'] as const) expect(sidebar).not.toContain(action)
    expect(entry(groups, 'sync')?.label).toBe('Mit Claude Code abgleichen')
  })

  it('greys out forking and syncing while the agent works', () => {
    const groups = chatMenu({ ...state, working: true, syncNames: 'Codex' })
    expect(entry(groups, 'fork')?.disabled).toBe(true)
    expect(entry(groups, 'sync')?.disabled).toBe(true)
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
