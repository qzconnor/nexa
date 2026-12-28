/** The sidebar as the user dragged it, in px. */
export const MIN_SIDEBAR_WIDTH = 200
export const MAX_SIDEBAR_WIDTH = 480
/** The page keeps the larger part of the window, however narrow that gets. */
const MAX_SHARE = 0.45

/** The most the sidebar may take of a window that wide. */
export function maxSidebarWidth(windowWidth: number): number {
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(windowWidth * MAX_SHARE)))
}

export function clampSidebarWidth(width: number, windowWidth: number): number {
  return Math.round(Math.min(maxSidebarWidth(windowWidth), Math.max(MIN_SIDEBAR_WIDTH, width)))
}

/** What was stored; null: never dragged, or nothing to read. */
export function parseSidebarWidth(raw: string): number | null {
  const width = Number(raw)
  return raw && Number.isFinite(width) && width >= MIN_SIDEBAR_WIDTH && width <= MAX_SIDEBAR_WIDTH ? width : null
}
