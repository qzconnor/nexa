import { onScopeDispose, shallowRef, watch, type Component, type Ref } from 'vue'

/** A dialog that comes as a chunk of its own. */
export interface IdleDialog {
  component: Component
  /** It was asked for and has to show now. */
  wanted: () => boolean
}

/** After the window is up: the first frames, the file and git panels and the CLIs have their turn first. */
const SETTLE_MS = 1500

/**
 * The dialogs to render: each joins once it is wanted, the rest one at a time while the window has
 * nothing to do, so the first opening doesn't wait for its chunk. All at once right after the start
 * they loaded, ran and mounted while the window still painted, for seconds on a slow computer.
 * One that joined stays.
 */
export function useIdleDialogs(dialogs: readonly IdleDialog[], ready: Ref<boolean>): Readonly<Ref<readonly IdleDialog[]>> {
  const shown = shallowRef<readonly IdleDialog[]>([])
  let timer: ReturnType<typeof setTimeout> | undefined
  let idle = 0

  function add(dialog: IdleDialog): void {
    if (!shown.value.includes(dialog)) shown.value = [...shown.value, dialog]
  }

  function next(): void {
    const dialog = dialogs.find((d) => !shown.value.includes(d))
    if (!dialog) return
    idle = requestIdleCallback(() => {
      add(dialog)
      next()
    })
  }

  watch(
    ready,
    (up, _before, onCleanup) => {
      if (!up) return
      for (const dialog of dialogs) onCleanup(watch(dialog.wanted, (wanted) => wanted && add(dialog), { immediate: true }))
      timer = setTimeout(next, SETTLE_MS)
    },
    { immediate: true },
  )
  onScopeDispose(() => {
    clearTimeout(timer)
    cancelIdleCallback(idle)
  })
  return shown
}
