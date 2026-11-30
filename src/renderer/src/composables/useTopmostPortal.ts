import { injectDialogRootContext } from 'reka-ui'
import { ref, watch, type Ref } from 'vue'

/**
 * A key for the portal of a dialog (or sheet, alert dialog) that changes each time it opens.
 *
 * A Teleport keeps the place in <body> it got when it mounted, and all dialogs share z-50, so the
 * one further down in <body> wins. The dialogs of App.vue are async chunks that mount in whatever
 * order their chunks load: the small login dialog came before the big settings dialog and showed
 * under it. Mounting the portal anew on each opening puts it at the end of <body>, so the dialog
 * opened last is on top, whatever the mount order. Its content isn't mounted while closed anyway.
 */
export function useTopmostPortal(): Ref<number> {
  const root = injectDialogRootContext()
  const key = ref(0)
  watch(root.open, (open) => {
    if (open) key.value++
  })
  return key
}
