import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

export type PathKind = 'file' | 'dir'

/** As many as a menu lists, each relative one in several folders it may be meant in. */
const MAX_PATHS = 500
/** A share that is offline lets `stat` wait long; the menu doesn't wait for it. */
const STAT_TIMEOUT_MS = 1500

/**
 * For each path whether it is a file or a folder, null for one that isn't there: the paths the chat's
 * menu found in a step or a message are mostly guesses, only the real ones are offered. Relative
 * paths are null, not resolved against the app's own folder.
 */
export async function pathKinds(paths: unknown): Promise<(PathKind | null)[]> {
  if (!Array.isArray(paths)) throw new Error('Die Pfade fehlen.')
  return Promise.all(paths.slice(0, MAX_PATHS).map((path) => (typeof path === 'string' && path && isAbsolute(path) ? kindOf(path) : null)))
}

async function kindOf(path: string): Promise<PathKind | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), STAT_TIMEOUT_MS)))
  const kind = stat(path).then(
    (s) => (s.isDirectory() ? 'dir' : s.isFile() ? 'file' : null),
    () => null,
  )
  try {
    return await Promise.race([kind, timeout])
  } finally {
    clearTimeout(timer)
  }
}
