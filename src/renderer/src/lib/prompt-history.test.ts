import { describe, expect, it } from 'vitest'
import type { ChatItem, UserItem } from '@shared/chat'
import { promptsOf, stepHistory, withRecalled, type HistoryWalk } from './prompt-history'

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
