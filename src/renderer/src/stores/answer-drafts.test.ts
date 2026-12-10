import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { answerKey, useAnswerDraftsStore } from './answer-drafts'

beforeEach(() => setActivePinia(createPinia()))

describe('useAnswerDraftsStore', () => {
  it('gives a card that comes back what was filled in before, until the question is answered', () => {
    const drafts = useAnswerDraftsStore()
    const key = answerKey(null, 'chat', 'q1')
    const picked = drafts.draft(key, 'picked', () => ({ a: [] as string[] }))
    picked.a.push('Ja')

    expect(drafts.draft(key, 'picked', () => ({ a: [] as string[] })).a).toEqual(['Ja'])
    // Another question, or the same one of another device, starts empty.
    expect(drafts.draft(answerKey(null, 'chat', 'q2'), 'picked', () => ({ a: [] as string[] })).a).toEqual([])
    expect(drafts.draft(answerKey('laptop', 'chat', 'q1'), 'picked', () => ({ a: [] as string[] })).a).toEqual([])

    drafts.drop(key)
    expect(drafts.draft(key, 'picked', () => ({ a: [] as string[] })).a).toEqual([])
    expect(drafts.draft(answerKey(null, 'chat', 'q2'), 'picked', () => ({ a: ['x'] })).a).toEqual([])
  })
})
