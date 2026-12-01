import { describe, expect, it } from 'vitest'
import type { ChatItem, UserItem } from '@shared/chat'
import { promptsOf, stepHistory, type HistoryWalk } from './prompt-history'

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
