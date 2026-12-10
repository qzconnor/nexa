import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { sideQuestionKey, useSideQuestionsStore } from './side-questions'

beforeEach(() => setActivePinia(createPinia()))

describe('side questions', () => {
  it('wait for their answer, or their error, per chat and device', async () => {
    const store = useSideQuestionsStore()
    const here = sideQuestionKey(null, 'c1')
    const there = sideQuestionKey('dev1', 'c1')
    let answer!: (text: string) => void
    const asked = store.ask(here, 'Warum?', () => new Promise((resolve) => (answer = (text) => resolve({ text }))))
    expect(store.list(here)).toMatchObject([{ question: 'Warum?', answer: null, error: null }])
    expect(store.list(there)).toEqual([])
    answer('Darum.')
    await asked
    expect(store.list(here)[0]?.answer).toEqual({ text: 'Darum.' })

    await store.ask(there, 'Und?', () => Promise.reject(new Error("Error invoking remote method 'sessions:side-question': Error: Claude Code läuft nicht.")))
    expect(store.list(there)[0]?.error).toBe('Claude Code läuft nicht.')
  })

  it('keep the last three, until closed', async () => {
    const store = useSideQuestionsStore()
    const key = sideQuestionKey(null, 'c1')
    for (const q of ['a', 'b', 'c', 'd']) await store.ask(key, q, async () => ({ text: q }))
    expect(store.list(key).map((q) => q.question)).toEqual(['b', 'c', 'd'])
    for (const q of [...store.list(key)]) store.dismiss(key, q.id)
    expect(store.list(key)).toEqual([])
  })
})
