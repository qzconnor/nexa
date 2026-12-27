import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { watch } from 'vue'

/**
 * Calls `fn` every `intervalMs` while the window is to be seen. Minimized or covered it rests: nobody
 * looks at what it would load. Back in sight it runs at once if a turn was left out.
 */
export function useVisibleInterval(fn: () => void, intervalMs: number): void {
  const visibility = useDocumentVisibility()
  let missed = false
  useIntervalFn(() => {
    if (visibility.value === 'visible') fn()
    else missed = true
  }, intervalMs)
  watch(visibility, (now) => {
    if (now !== 'visible' || !missed) return
    missed = false
    fn()
  })
}
