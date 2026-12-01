import { computed, type ComputedRef, type MaybeRefOrGetter, toValue } from 'vue'
import { chatsByName, nameKey } from '@shared/chat-refs'
import { nexaCategoryOn } from '@shared/nexa-tools'
import type { MarkdownChats } from '@/composables/useMarkdown'
import type { ChatChoice } from '@/lib/composer-suggest'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { attempt } from '@/lib/errors'

/** A chat's id per folded title (the current and latest first), and every chat's id; one per device's sessions store. */
interface ChatIndex {
  byName: ComputedRef<Map<string, readonly string[]>>
  ids: ComputedRef<ReadonlySet<string>>
}
const indexes = new WeakMap<object, ChatIndex>()

function sameNames(a: Map<string, readonly string[]>, b: Map<string, readonly string[]>): boolean {
  if (a.size !== b.size) return false
  for (const [key, ids] of a) {
    const other = b.get(key)
    if (!other || other.length !== ids.length || other.some((id, i) => id !== ids[i])) return false
  }
  return true
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((id) => b.has(id))
}

/**
 * Shared by every message, and kept the same objects while no title or chat changes: a chat's list
 * changing (a turn ends, a preview grows) doesn't render every message that names a chat again.
 */
function chatIndex(sessions: ReturnType<typeof useSessionsStore>): ChatIndex {
  let index = indexes.get(sessions)
  if (!index) {
    index = {
      byName: computed((previous) => {
        const next = new Map([...chatsByName(sessions.metas)].map(([key, metas]) => [key, metas.map((meta) => meta.id)]))
        return previous && sameNames(previous, next) ? previous : next
      }),
      ids: computed((previous) => {
        const next = new Set(sessions.metas.map((meta) => meta.id))
        return previous && sameIds(previous, next) ? previous : next
      }),
    }
    indexes.set(sessions, index)
  }
  return index
}

/**
 * The chats a `#` reference (shared/chat-refs.ts) or an agent's `[Titel](nexa-chat:ID)` can name from
 * the chat `self`: the other chats of the device it runs on, where its agent looks them up. A name
 * resolves as the completion writes it, the whole title; where two chats share one, the current and
 * latest wins, as Nexa resolves it for the agent. Only while the agents have the chat tools: else
 * `#` means nothing to them.
 */
export function useChatRefs(self: MaybeRefOrGetter<string | undefined>) {
  const sessions = useSessionsStore()
  const projects = useProjectsStore()
  const settings = useSettingsStore()
  const ui = useUiStore()
  const index = chatIndex(sessions)

  const enabled = computed(() => nexaCategoryOn(settings.settings.tools, 'chat'))

  /** The id of the chat a name means, or null. */
  function resolve(name: string): string | null {
    const id = toValue(self)
    return index.byName.value.get(nameKey(name))?.find((other) => other !== id) ?? null
  }

  /** For the messages' Markdown: the same object for good, so that passing it renders nothing again. */
  const links: MarkdownChats = { resolve, has: (id) => index.ids.value.has(id) }

  /** What `#` offers: the other current chats, the latest first. */
  const choices = computed<ChatChoice[]>(() => {
    const id = toValue(self)
    return sessions.metas
      .filter((meta) => meta.id !== id && !meta.archived && meta.title.trim())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((meta) => ({ id: meta.id, title: meta.title, provider: meta.provider, project: projects.get(meta.projectId)?.name }))
  })

  /** Opens a chat a message or the composer names. */
  function open(id: string): void {
    ui.view = 'chat'
    void attempt(() => sessions.open(id), 'Session ließ sich nicht öffnen')
  }

  return { enabled, resolve, links, choices, open, title: (id: string) => sessions.get(id)?.title }
}
