import { defineStore } from 'pinia'
import { reactive } from 'vue'
import type { SideAnswer } from '@shared/types'
import { errorMessage } from '@/lib/errors'

/** A question beside the conversation (`/btw`), with its answer once it came. */
export interface SideQuestion {
  id: number
  question: string
  answer: SideAnswer | null
  error: string | null
}

/** Shown above the composer at most; an older one goes when a new one comes. */
const KEPT = 3

/** The chat's key: chats of different devices may share an id. */
export const sideQuestionKey = (device: string | null, sessionId: string) => `${device ?? ''}:${sessionId}`

/**
 * The side questions (`/btw`) of the chats in this window, until they are closed. They go into neither
 * the chat's history nor the agent's context, so they live here only, not in the main process.
 */
export const useSideQuestionsStore = defineStore('sideQuestions', () => {
  const byChat = reactive(new Map<string, SideQuestion[]>())
  let next = 0

  function list(key: string): SideQuestion[] {
    return byChat.get(key) ?? []
  }

  async function ask(key: string, question: string, call: () => Promise<SideAnswer>): Promise<void> {
    const entry = reactive<SideQuestion>({ id: ++next, question, answer: null, error: null })
    byChat.set(key, [...list(key), entry].slice(-KEPT))
    try {
      entry.answer = await call()
    } catch (error) {
      entry.error = errorMessage(error)
    }
  }

  function dismiss(key: string, id: number): void {
    const left = list(key).filter((q) => q.id !== id)
    if (left.length) byChat.set(key, left)
    else byChat.delete(key)
  }

  return { list, ask, dismiss }
})
