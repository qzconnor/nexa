import { computed, type ComputedRef, type MaybeRefOrGetter, toValue } from 'vue'
import { chatsByName, nameKey } from '@shared/chat-refs'
import { nexaCategoryOn } from '@shared/nexa-tools'
import type { ChatChoice } from '@/lib/composer-suggest'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'

/** A chat's id per folded title, the current and latest first; one per device's sessions store. */
type NameIndex = ComputedRef<Map<string, readonly string[]>>
const indexes = new WeakMap<object, NameIndex>()

function sameIndex(a: Map<string, readonly string[]>, b: Map<string, readonly string[]>): boolean {
  if (a.size !== b.size) return false
  for (const [key, ids] of a) {
    const other = b.get(key)
    if (!other || other.length !== ids.length || other.some((id, i) => id !== ids[i])) return false
  }
  return true
}

/**
 * Shared by every message: kept the same object while no title changes, so that a chat's list changing
 * (a turn ends, a preview grows) doesn't render every prompt with a `#` in it again.
 */
function nameIndex(sessions: ReturnType<typeof useSessionsStore>): NameIndex {
  let index = indexes.get(sessions)
  if (!index) {
    index = computed((previous) => {
      const next = new Map([...chatsByName(sessions.metas)].map(([key, metas]) => [key, metas.map((meta) => meta.id)]))
      return previous && sameIndex(previous, next) ? previous : next
    })
    indexes.set(sessions, index)
  }
  return index
}

/**
 * The chats a `#` reference (shared/chat-refs.ts) can name from the chat `self`: the other chats of the
 * device it runs on, where its agent looks them up. A name resolves as the completion writes it, the
 * whole title; where two chats share one, the current and latest wins, as chat_send would pick it.
 * Only while the agents have the chat tools: else `#` means nothing to them.
 */
export function useChatRefs(self: MaybeRefOrGetter<string | undefined>) {
  const sessions = useSessionsStore()
  const projects = useProjectsStore()
  const settings = useSettingsStore()
  const index = nameIndex(sessions)

  const enabled = computed(() => nexaCategoryOn(settings.settings.tools, 'chat'))

  /** The id of the chat a name means, or null. */
  function resolve(name: string): string | null {
    const id = toValue(self)
    return index.value.get(nameKey(name))?.find((other) => other !== id) ?? null
  }

  /** What `#` offers: the other current chats, the latest first. */
  const choices = computed<ChatChoice[]>(() => {
    const id = toValue(self)
    return sessions.metas
      .filter((meta) => meta.id !== id && !meta.archived && meta.title.trim())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((meta) => ({ id: meta.id, title: meta.title, provider: meta.provider, project: projects.get(meta.projectId)?.name }))
  })

  return { enabled, resolve, choices }
}
