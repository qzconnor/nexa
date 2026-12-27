import { computed, type ComputedRef, type Ref } from 'vue'

/** Rows the window moves by at a time. */
const STEP = 5

/**
 * Which rows of a long list are drawn: those in sight and `overscan` more at both ends. The window moves
 * in steps of a few rows, so scrolling draws anew every few rows instead of with every pixel. `last` is
 * the row after the last one and may lie past the list's end.
 */
export function useRowWindow(options: {
  scrollTop: Readonly<Ref<number>>
  viewHeight: Readonly<Ref<number>>
  rowHeight: Readonly<Ref<number>>
  overscan: number
}): { first: ComputedRef<number>; last: ComputedRef<number> } {
  const { scrollTop, viewHeight, rowHeight, overscan } = options
  return {
    first: computed(() => Math.max(0, Math.floor(scrollTop.value / rowHeight.value / STEP) * STEP - overscan)),
    last: computed(() => Math.ceil((scrollTop.value + viewHeight.value) / rowHeight.value / STEP) * STEP + overscan),
  }
}
