import { defineStore } from 'pinia'
import { reactive } from 'vue'

/** The key of an agent's question: by device (null: this one), chat and question. */
export const answerKey = (device: string | null, sessionId: string, itemId: string): string => `${device ?? ''}\n${sessionId}\n${itemId}`

/**
 * What is filled into an agent's question but not sent yet (InteractionCard and its forms): options
 * picked, answers typed, form fields, changes to a plan. The card lives only while its chat is on
 * screen; one that comes back (the chat opened again, the inbox) finds it here as it was left. Gone once
 * the question is answered or withdrawn.
 */
export const useAnswerDraftsStore = defineStore('answer-drafts', () => {
  const drafts = new Map<string, object>()

  /** The draft `part` of the question `key`, made by `init` the first time: the same object each time after. */
  function draft<T extends object>(key: string, part: string, init: () => T): T {
    const id = `${key}\n${part}`
    let found = drafts.get(id) as T | undefined
    if (!found) {
      found = reactive(init()) as T
      drafts.set(id, found)
    }
    return found
  }

  function drop(key: string): void {
    for (const id of [...drafts.keys()]) if (id.startsWith(`${key}\n`)) drafts.delete(id)
  }

  return { draft, drop }
})
