import { describe, expect, it } from 'vitest'
import { desktopMeta, parseArchivedIndex, parseDesktopSession } from './claude-desktop'

describe('parseDesktopSession', () => {
  it('reads what a chat takes over, in Nexa’s words', () => {
    expect(
      parseDesktopSession({
        sessionId: 'local_1',
        cliSessionId: 'c1',
        title: '  Export bauen ',
        isArchived: false,
        model: 'claude-sonnet-4-6',
        effort: 'medium',
        effortInherited: false,
        permissionMode: 'plan',
      }),
    ).toEqual({ id: 'c1', title: 'Export bauen', archived: false, model: 'claude-sonnet-4-6', effort: 'medium', permissionMode: 'plan' })
  })

  it('leaves out what isn’t as expected, and takes the archive from its index too', () => {
    expect(parseDesktopSession({ sessionId: 'local_1', title: 'Ohne Session' })).toBeNull()
    expect(parseDesktopSession({ cliSessionId: '../x' })).toBeNull()
    expect(parseDesktopSession(null)).toBeNull()
    expect(
      parseDesktopSession({ sessionId: 'local_2', cliSessionId: 'c2', effort: 'high', effortInherited: true, permissionMode: 'irgendwas', title: '' }, new Set(['local_2'])),
    ).toEqual({ id: 'c2', title: null, archived: true, model: null, effort: null, permissionMode: null })
  })

  it('maps Claude Code’s modes', () => {
    const mode = (permissionMode: string) => parseDesktopSession({ cliSessionId: 'c', permissionMode })?.permissionMode
    expect(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'].map(mode)).toEqual(['ask', 'edits', 'plan', 'auto', 'full'])
  })
})

describe('parseArchivedIndex', () => {
  it('reads the archived sessions, and nothing from what it doesn’t know', () => {
    expect(parseArchivedIndex('{"v":1,"archived":["local_1","local_2"]}')).toEqual(['local_1', 'local_2'])
    expect(parseArchivedIndex('{"v":1}')).toEqual([])
    expect(parseArchivedIndex('kaputt')).toEqual([])
  })
})

describe('desktopMeta', () => {
  it('sets only what Claude Desktop knows', () => {
    expect(desktopMeta({ id: 'c', title: null, archived: false, model: null, effort: null, permissionMode: null })).toEqual({})
    expect(desktopMeta({ id: 'c', title: 'Frage', archived: true, model: 'claude-opus-5-5', effort: 'xhigh', permissionMode: 'auto' })).toEqual({
      title: 'Frage',
      titleSource: 'user',
      archived: true,
      model: 'claude-opus-5-5',
      effort: 'xhigh',
      permissionMode: 'auto',
    })
  })
})
