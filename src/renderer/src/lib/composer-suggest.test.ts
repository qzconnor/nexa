import { describe, expect, it } from 'vitest'
import type { CommandOption } from '@shared/types'
import { applySuggestion, filterChats, filterCommands, findPaths, suggestionText, triggerAt, typedOut, type ChatChoice } from './composer-suggest'

const cmd = (name: string, extra: Partial<CommandOption> = {}): CommandOption => ({ name, kind: 'command', insert: `/${name}`, ...extra })

describe('triggerAt', () => {
  it('finds a command only as the first word', () => {
    expect(triggerAt('/rev', 4, 'claude')).toEqual({ kind: 'command', query: 'rev', from: 0, to: 4 })
    expect(triggerAt('/', 1, 'claude')).toEqual({ kind: 'command', query: '', from: 0, to: 1 })
    expect(triggerAt('mach /rev', 9, 'claude')).toBeNull()
    expect(triggerAt('/review jetzt', 13, 'claude')).toBeNull()
  })

  it('replaces the rest of the word after the cursor', () => {
    expect(triggerAt('/reviewx dies', 3, 'claude')).toEqual({ kind: 'command', query: 're', from: 0, to: 8 })
  })

  it('finds skills for Codex only', () => {
    expect(triggerAt('nutze $pdf', 10, 'codex')).toEqual({ kind: 'skill', query: 'pdf', from: 6, to: 10 })
    expect(triggerAt('nutze $pdf', 10, 'claude')).toBeNull()
    expect(triggerAt('kostet a$b', 10, 'codex')).toBeNull()
  })

  it('finds files after @, with and without quotes', () => {
    expect(triggerAt('schau @src/ma', 13, 'claude')).toEqual({ kind: 'file', query: 'src/ma', from: 6, to: 13 })
    expect(triggerAt('@', 1, 'codex')).toEqual({ kind: 'file', query: '', from: 0, to: 1 })
    expect(triggerAt('mail@host', 9, 'claude')).toBeNull()
    expect(triggerAt('lies @"My Docs/a', 16, 'claude')).toEqual({ kind: 'file', query: 'My Docs/a', from: 5, to: 16 })
  })

  it('takes a quoted path up to its closing quote', () => {
    const text = 'lies @"My Docs/a.md" bitte'
    expect(triggerAt(text, 14, 'claude')).toMatchObject({ kind: 'file', query: 'My Docs', from: 5, to: 20 })
    expect(triggerAt(text, 9, 'claude')).toMatchObject({ query: 'My', to: 20 })
  })
})

describe('filterCommands', () => {
  const list = [cmd('review'), cmd('rea:investigate_feature', { kind: 'mcp' }), cmd('init', { description: 'Review the repo' }), cmd('compact', { aliases: ['rv'] })]

  it('keeps the order of the CLI without a query', () => {
    expect(filterCommands(list, '').map((c) => c.name)).toEqual(['review', 'rea:investigate_feature', 'init', 'compact'])
  })

  it('ranks name, start of a part, alias, then description', () => {
    expect(filterCommands(list, 're').map((c) => c.name)).toEqual(['review', 'rea:investigate_feature', 'init'])
    expect(filterCommands(list, 'inv').map((c) => c.name)).toEqual(['rea:investigate_feature'])
    expect(filterCommands(list, 'rv').map((c) => c.name)).toEqual(['compact'])
    expect(filterCommands(list, 'repo').map((c) => c.name)).toEqual(['init'])
  })

  it('narrows to a kind', () => {
    expect(filterCommands(list, '', 'mcp').map((c) => c.name)).toEqual(['rea:investigate_feature'])
  })
})

describe('findPaths', () => {
  const paths = ['README.md', 'src/main.ts', 'src/lib/main-utils.ts', 'docs/Main Notes.md', 'package.json']

  it('lists the top level, folders first, without a query', () => {
    expect(findPaths(paths, '')).toEqual([
      { path: 'docs', dir: true },
      { path: 'src', dir: true },
      { path: 'package.json', dir: false },
      { path: 'README.md', dir: false },
    ])
  })

  it('lists a folder after its slash', () => {
    expect(findPaths(paths, 'src/')).toEqual([
      { path: 'src/lib', dir: true },
      { path: 'src/main.ts', dir: false },
    ])
  })

  it('ranks names before paths, shorter first', () => {
    expect(findPaths(paths, 'main').map((e) => e.path)).toEqual(['src/main.ts', 'docs/Main Notes.md', 'src/lib/main-utils.ts'])
    expect(findPaths(paths, 'src/m').map((e) => e.path)).toEqual(['src/main.ts'])
  })
})

describe('applySuggestion', () => {
  it('puts a command with a space in place of the trigger', () => {
    const text = '/rev'
    const trigger = triggerAt(text, 4, 'claude')!
    expect(applySuggestion(text, trigger, { type: 'command', option: cmd('review') })).toEqual({ text: '/review ', cursor: 8 })
  })

  it('inserts the full name of an MCP prompt', () => {
    const option: CommandOption = { name: 'rea:inv', kind: 'mcp', insert: '/rea:inv (MCP)' }
    expect(suggestionText({ type: 'command', option })).toBe('/rea:inv (MCP) ')
  })

  it('keeps a folder open and quotes paths with spaces', () => {
    expect(suggestionText({ type: 'file', path: 'src', dir: true })).toBe('@src/')
    expect(suggestionText({ type: 'file', path: 'My Docs', dir: true })).toBe('@"My Docs/')
    expect(suggestionText({ type: 'file', path: 'My Docs/a.md', dir: false })).toBe('@"My Docs/a.md" ')
  })

  it('does not double a following space', () => {
    const text = 'lies @ma bitte'
    const trigger = triggerAt(text, 8, 'claude')!
    expect(applySuggestion(text, trigger, { type: 'file', path: 'src/main.ts', dir: false })).toEqual({ text: 'lies @src/main.ts bitte', cursor: 18 })
  })

  it('replaces a quoted path whole', () => {
    const text = 'lies @"My Docs/a" bitte'
    const trigger = triggerAt(text, 10, 'claude')!
    expect(applySuggestion(text, trigger, { type: 'file', path: 'My Docs/a.md', dir: false }).text).toBe('lies @"My Docs/a.md" bitte')
  })
})

describe('chats after #', () => {
  const chats: ChatChoice[] = [
    { id: 'a', title: 'Server-Umbau', provider: 'claude', project: 'nexa' },
    { id: 'b', title: 'Nexa-Server', provider: 'codex', project: 'nexa' },
    { id: 'c', title: 'Code Review', provider: 'claude', project: 'tools' },
  ]

  it('triggers only while the agents have the chat tools', () => {
    expect(triggerAt('frag #Nex', 9, 'claude', { chats: true })).toEqual({ kind: 'chat', query: 'Nex', from: 5, to: 9 })
    expect(triggerAt('#', 1, 'codex', { chats: true })).toEqual({ kind: 'chat', query: '', from: 0, to: 1 })
    expect(triggerAt('frag #Nex', 9, 'claude')).toBeNull()
    expect(triggerAt('Ticket a#12', 11, 'claude', { chats: true })).toBeNull()
    expect(triggerAt('# Titel', 7, 'claude', { chats: true })).toBeNull()
  })

  it('takes a quoted title up to its closing quote', () => {
    const text = 'an #"Code Re" bitte'
    expect(triggerAt(text, 12, 'claude', { chats: true })).toEqual({ kind: 'chat', query: 'Code Re', from: 3, to: 13 })
  })

  it('ranks the title, its start, a word in it, then the project', () => {
    expect(filterChats(chats, '').map((c) => c.id)).toEqual(['a', 'b', 'c'])
    expect(filterChats(chats, 'server').map((c) => c.id)).toEqual(['a', 'b'])
    expect(filterChats(chats, 'nexa').map((c) => c.id)).toEqual(['b', 'a'])
    expect(filterChats(chats, 'tools').map((c) => c.id)).toEqual(['c'])
  })

  it('writes the title, quoted when it has spaces', () => {
    const text = 'frag #nex bitte'
    const trigger = triggerAt(text, 9, 'claude', { chats: true })!
    expect(applySuggestion(text, trigger, { type: 'chat', chat: chats[1]! })).toEqual({ text: 'frag #Nexa-Server bitte', cursor: 18 })
    expect(suggestionText({ type: 'chat', chat: chats[2]! })).toBe('#"Code Review" ')
  })
})

describe('typedOut', () => {
  const chat: ChatChoice = { id: 'b', title: 'Code Review', provider: 'claude' }

  it('lets Enter through for a finished chat or file, not for a part of it', () => {
    const text = 'frag #"Code Review"'
    expect(typedOut(text, triggerAt(text, 18, 'claude', { chats: true })!, { type: 'chat', chat })).toBe(true)
    const part = 'frag #"Code Re'
    expect(typedOut(part, triggerAt(part, 14, 'claude', { chats: true })!, { type: 'chat', chat })).toBe(false)
    const file = 'lies @src/main.ts'
    expect(typedOut(file, triggerAt(file, 17, 'claude')!, { type: 'file', path: 'src/main.ts', dir: false })).toBe(true)
    expect(typedOut('lies @src', triggerAt('lies @src', 9, 'claude')!, { type: 'file', path: 'src', dir: true })).toBe(false)
  })

  it('runs a command typed out only with nothing after it', () => {
    expect(typedOut('/review', triggerAt('/review', 7, 'claude')!, { type: 'command', option: cmd('review') })).toBe(true)
    expect(typedOut('/rev', triggerAt('/rev', 4, 'claude')!, { type: 'command', option: cmd('review') })).toBe(false)
  })
})
