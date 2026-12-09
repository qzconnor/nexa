import { defineStore } from 'pinia'
import { apiOf } from './device'

export interface Draft {
  text: string
  images: string[]
}

type Inserter = (text: string) => void
type Reader = () => Draft
type Returner = (draft: Draft) => void

/** A prompt that didn't go, back in front of what was written since (its pictures first). */
export function returnedDraft(back: Draft, now: Draft | undefined): Draft {
  const text = now?.text.trim() ? `${back.text}\n${now.text}` : back.text
  return { text, images: [...back.images, ...(now?.images ?? []).filter((path) => !back.images.includes(path))] }
}

/**
 * What is written in the composers but not sent, by chat, and text that other parts of the window put
 * into them: a file mentioned in the file tree, review comments on changes. The composer showing a chat
 * puts it at its cursor; for a chat not on screen it goes to the end of its draft.
 */
export const useComposerStore = defineStore('composer', () => {
  const drafts = new Map<string, Draft>()
  const inserters = new Map<string, Inserter>()
  const readers = new Map<string, Reader>()
  const returners = new Map<string, Returner>()

  const draftOf = (key: string): Draft | undefined => drafts.get(key)

  /** What is written for the chat right now: in the composer that shows it, else its saved draft. */
  function liveDraft(key: string): Draft | undefined {
    const read = readers.get(key)
    if (!read) return drafts.get(key)
    const draft = read()
    return draft.text || draft.images.length ? { text: draft.text, images: [...draft.images] } : undefined
  }

  function saveDraft(key: string, draft: Draft): void {
    if (draft.text || draft.images.length) drafts.set(key, { text: draft.text, images: [...draft.images] })
    else drafts.delete(key)
  }

  /**
   * The composer that shows the chat `key` takes the text inserted for it, tells what it holds and takes
   * prompts back that didn't go, until `detach`.
   */
  function attach(key: string, insert: Inserter, read?: Reader, giveBack?: Returner): void {
    inserters.set(key, insert)
    if (read) readers.set(key, read)
    else readers.delete(key)
    if (giveBack) returners.set(key, giveBack)
    else returners.delete(key)
  }

  function detach(key: string, insert: Inserter): void {
    if (inserters.get(key) !== insert) return
    inserters.delete(key)
    readers.delete(key)
    returners.delete(key)
  }

  /**
   * A prompt of chat `key` that didn't go (sending failed): into the composer that shows the chat now,
   * else into its draft, so it isn't lost with the field that was cleared when it was sent.
   */
  function giveBack(key: string, draft: Draft): void {
    const back = returners.get(key)
    if (back) return back(draft)
    saveDraft(key, returnedDraft(draft, drafts.get(key)))
  }

  function insert(key: string, text: string): void {
    const inserter = inserters.get(key)
    if (inserter) return inserter(text)
    const draft = drafts.get(key) ?? { text: '', images: [] }
    const gap = draft.text && !/\s$/.test(draft.text) ? ' ' : ''
    drafts.set(key, { ...draft, text: `${draft.text}${gap}${text}` })
  }

  // The project's files for `@`. Asked again after a while: the agent adds and removes files as it works.
  const fileLists = new Map<string, { at: number; list: Promise<readonly string[]> }>()
  const FILES_MAX_AGE_MS = 20_000

  /** The files of a project folder of `device` (null: this one), relative to it. */
  function filesOf(root: string, device: string | null = null): Promise<readonly string[]> {
    const key = `${device ?? ''}\0${root}`
    const cached = fileLists.get(key)
    if (cached && Date.now() - cached.at < FILES_MAX_AGE_MS) return cached.list
    const list = apiOf(device)
      .files.searchList(root)
      .then((result) => Object.freeze(result.paths))
      .catch(() => cached?.list ?? ([] as readonly string[]))
    fileLists.set(key, { at: Date.now(), list })
    return list
  }

  // The start page has no chat to read earlier prompts from: it walks through what was sent this run.
  const sent: string[] = []
  const SENT_MAX = 100

  function remember(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) return
    const at = sent.indexOf(trimmed)
    if (at !== -1) sent.splice(at, 1)
    sent.unshift(trimmed)
    sent.length = Math.min(sent.length, SENT_MAX)
  }

  /** Prompts sent from any composer of this window this run, newest first. */
  const recentPrompts = (): string[] => [...sent]

  return { draftOf, liveDraft, saveDraft, attach, detach, giveBack, insert, filesOf, remember, recentPrompts }
})
