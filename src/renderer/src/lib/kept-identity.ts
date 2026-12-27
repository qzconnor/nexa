import { toRaw } from 'vue'
import { sameData } from '@shared/utils'

/**
 * `next` with the entries of `old` that say the same, and `old` itself when nothing changed. The main
 * process sends its whole list for a change of one entry, all of it new objects: taken as it comes, every
 * row that shows an entry would render again.
 */
export function keepSame<T extends { id: string }>(old: readonly T[], next: T[]): T[] {
  const before = toRaw(old)
  const byId = new Map(before.map((entry) => [entry.id, toRaw(entry)]))
  let same = before.length === next.length
  const list = next.map((entry, i) => {
    const had = byId.get(entry.id)
    const kept = had && sameData(had, entry) ? had : entry
    if (same && toRaw(before[i]) !== kept) same = false
    return kept
  })
  return same ? (old as T[]) : list
}

/** `old` when `next` has the same entries: a computed that answers with it wakes nobody up. */
export function keepSet<T>(old: Set<T> | undefined, next: Set<T>): Set<T> {
  if (old?.size !== next.size) return next
  for (const entry of next) if (!old.has(entry)) return next
  return old
}
