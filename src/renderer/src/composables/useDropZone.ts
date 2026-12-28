import { useEventListener } from '@vueuse/core'
import { ref, type Ref } from 'vue'

/**
 * An area files can be dropped on: `over` is true while something it `accepts` is dragged above it.
 * `dragleave` also fires on the way from one child to the next; only the one that leaves the area counts,
 * so the hint doesn't flicker. What it doesn't accept (a chat of the sidebar, selected text) goes on as if
 * the area weren't there.
 */
export function useDropZone(zone: Ref<HTMLElement | null>, options: { accepts: (types: readonly string[]) => boolean; drop: (data: DataTransfer) => void }) {
  const over = ref(false)
  /** The kinds of what is dragged above it now. */
  const types = ref<readonly string[]>([])
  const accepted = (event: DragEvent) => !!event.dataTransfer && options.accepts(event.dataTransfer.types)

  useEventListener(zone, 'dragover', (event: DragEvent) => {
    if (!accepted(event)) return
    event.preventDefault()
    if (over.value) return
    types.value = [...event.dataTransfer!.types]
    over.value = true
  })
  useEventListener(zone, 'dragleave', (event: DragEvent) => {
    if (!(event.relatedTarget instanceof Node) || !zone.value?.contains(event.relatedTarget)) over.value = false
  })
  useEventListener(zone, 'drop', (event: DragEvent) => {
    over.value = false
    if (!accepted(event)) return
    event.preventDefault()
    options.drop(event.dataTransfer!)
  })
  return { over, types }
}
