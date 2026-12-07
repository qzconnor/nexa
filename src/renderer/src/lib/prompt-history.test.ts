import { describe, expect, it } from 'vitest'
import type { ChatItem, NoticeItem, UserItem } from '@shared/chat'
import { currentPrompts, promptPreview, promptsOf, stepHistory, withRecalled, type HistoryWalk } from './prompt-history'

const user = (id: string, text: string, extra: Partial<UserItem> = {}): UserItem => ({ id, kind: 'user', ts: 0, provider: 'claude', text, ...extra })

describe('promptsOf', () => {
  it('lists the user prompts newest first, each once, the waiting ones first', () => {
    const items: ChatItem[] = [
      user('u1', 'erste Frage'),
      { id: 'a1', kind: 'assistant', ts: 0, provider: 'claude', text: 'Antwort' },
      user('u2', '  zweite Frage  '),
      user('u3', 'erste Frage'),
    ]
    expect(promptsOf(items, [user('q1', 'wartet noch')])).toEqual(['wartet noch', 'erste Frage', 'zweite Frage'])
  })

  it('leaves out what was not written by the user', () => {
    const items: ChatItem[] = [
      user('u1', 'meins'),
      user('h1', 'Kontext für die neue CLI', { handoff: true }),
      user('w1', 'Weiter nach „git push“', { afterShell: true }),
      user('c1', 'von einem anderen Chat', { from: { sessionId: 's2', title: 'Anderer', provider: 'codex' } }),
      user('s1', 'an den Subagenten', { parentId: 'agent-1' }),
      user('e1', '   '),
    ]
    expect(promptsOf(items)).toEqual(['meins'])
  })
})

describe('stepHistory', () => {
  const walk: HistoryWalk = { entries: ['neu', 'alt'], index: -1, draft: 'Entwurf' }

  it('goes back to the oldest and forward to what was written', () => {
    expect(stepHistory(walk, true)).toEqual({ index: 0, text: 'neu' })
    expect(stepHistory({ ...walk, index: 0 }, true)).toEqual({ index: 1, text: 'alt' })
    expect(stepHistory({ ...walk, index: 1 }, false)).toEqual({ index: 0, text: 'neu' })
    expect(stepHistory({ ...walk, index: 0 }, false)).toEqual({ index: -1, text: 'Entwurf' })
  })

  it('stops at either end', () => {
    expect(stepHistory({ ...walk, index: 1 }, true)).toBeNull()
    expect(stepHistory(walk, false)).toBeNull()
    expect(stepHistory({ entries: [], index: -1, draft: '' }, true)).toBeNull()
  })
})

describe('withRecalled', () => {
  it('puts the waiting prompts into the empty field, oldest first, with their pictures', () => {
    const back = [user('q1', 'mach das'), user('q2', '  und dann das  ', { images: ['C:\\a.png'] })]
    expect(withRecalled({ text: '', images: [] }, back)).toEqual({ text: 'mach das\n\nund dann das', images: ['C:\\a.png'], caret: 22 })
  })

  it('keeps what was written after them, and the pictures attached', () => {
    const next = withRecalled({ text: 'noch was', images: ['C:\\b.png'] }, [user('q1', 'mach das', { images: ['C:\\a.png', 'C:\\b.png'] })])
    expect(next).toEqual({ text: 'mach das\n\nnoch was', images: ['C:\\a.png', 'C:\\b.png'], caret: 8 })
  })

  it('leaves out a field of blanks and prompts with pictures only', () => {
    expect(withRecalled({ text: '  ', images: [] }, [user('q1', '', { images: ['C:\\a.png'] })])).toEqual({ text: '', images: ['C:\\a.png'], caret: 0 })
  })
})

describe('currentPrompts', () => {
  const notice = (id: string, extra: Partial<NoticeItem> = {}): NoticeItem => ({ id, kind: 'notice', ts: 0, provider: 'claude', level: 'info', text: 'Hinweis', ...extra })

  it('lists the user prompts oldest first, without what the user did not write', () => {
    const items: ChatItem[] = [
      user('u1', 'erste'),
      { id: 'a1', kind: 'assistant', ts: 0, provider: 'claude', text: 'Antwort' },
      user('h1', 'Kontext', { handoff: true }),
      user('s1', 'an den Subagenten', { parentId: 'agent-1' }),
      user('u2', 'erste'),
      user('e1', '  '),
      user('i1', '', { images: ['/tmp/a.png'] }),
    ]
    expect(currentPrompts(items).map((p) => p.id)).toEqual(['u1', 'u2', 'i1'])
  })

  it('starts below the last /clear of the main thread', () => {
    const items: ChatItem[] = [
      user('u1', 'vorher'),
      notice('c1', { cleared: true }),
      user('u2', 'dazwischen'),
      notice('c2', { cleared: true }),
      user('u3', 'danach'),
      notice('n1', { compaction: { trigger: 'auto' } as NoticeItem['compaction'] }),
      user('u4', 'nach dem Zusammenfassen'),
    ]
    expect(currentPrompts(items).map((p) => p.id)).toEqual(['u3', 'u4'])
  })

  it('has none right after a /clear', () => {
    expect(currentPrompts([user('u1', 'vorher'), notice('c1', { cleared: true })])).toEqual([])
  })
})

describe('promptPreview', () => {
  it('folds the whitespace of a short prompt into one line', () => {
    expect(promptPreview({ text: '  Mach   das\n\nbitte  schnell ' })).toBe('Mach das bitte schnell')
  })

  it('cuts a long prompt at a word', () => {
    expect(promptPreview({ text: 'eins zwei drei vier fünf' }, 16)).toBe('eins zwei drei …')
  })

  it('cuts a long word where it must', () => {
    expect(promptPreview({ text: `siehe /tmp/${'a'.repeat(40)}` }, 20)).toBe(`siehe /tmp/${'a'.repeat(9)} …`)
  })

  it('brings a match far in into the line, from a word before it', () => {
    const text = `${'wort '.repeat(30)}hier steht der Treffer und danach noch mehr Text`
    const line = promptPreview({ text }, 40, ['treffer'])
    expect(line.startsWith('… ')).toBe(true)
    expect(line).toContain('Treffer')
    expect(line.length).toBeLessThanOrEqual(40 + 4)
  })

  it('keeps the start for a match early in the text', () => {
    expect(promptPreview({ text: 'Treffer gleich vorn und dann noch eine Menge mehr' }, 20, ['treffer'])).toBe('Treffer gleich vorn …')
  })

  it('names the pictures of a prompt without text', () => {
    expect(promptPreview({ text: '', images: ['a.png'] })).toBe('Bild')
    expect(promptPreview({ text: ' ', images: ['a.png', 'b.png'] })).toBe('2 Bilder')
  })
})
