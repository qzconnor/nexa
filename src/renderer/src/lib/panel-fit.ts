/** The chat keeps at least this much room (px) beside the panels. */
export const MIN_CHAT_WIDTH = 360
/** The file tree doesn't get narrower than this. */
const MIN_TREE_WIDTH = 180
/** Nor the terminal and the browser, as long as the chat has its room. */
const MIN_SIDE_WIDTH = 320
/** In an area too narrow for the chat and one panel, the panel takes this share. */
const NARROW_SHARE = 0.45

/** The team beside the chat doesn't get narrower than this while there is room. */
const MIN_TEAM_WIDTH = 260

/** The team's width: as dragged (`want`), less where the chat, and one more panel with `others` open, need the room. */
export function fitTeam(area: number, want: number, others: boolean): number {
  if (area <= 0) return want
  const room = area - MIN_CHAT_WIDTH - (others ? MIN_SIDE_WIDTH : 0)
  if (room >= MIN_TEAM_WIDTH) return Math.min(want, room)
  return Math.min(MIN_TEAM_WIDTH, Math.round(area * (others ? 0.3 : NARROW_SHARE)))
}

export interface PanelWidths {
  /** 0: closed. */
  tree: number
  terminal: number
  browser: number
}

export interface PanelFit extends PanelWidths {
  /** No room for both side by side: the terminal and the browser stand one above the other, each this wide. */
  stacked: boolean
}

/**
 * How wide the panels beside the chat may be, all of them together, so that the chat keeps its room: as
 * the user dragged them (`want`) while that fits, else the terminal and the browser give way in
 * proportion, then the tree, and at last the two share one column. What the user dragged stays saved: a
 * wider window shows it again.
 */
export function fitPanels(area: number, want: PanelWidths): PanelFit {
  // Not measured yet: as dragged, instead of a jump from the smallest widths.
  if (area <= 0) return { ...want, stacked: false }
  const open = [want.terminal, want.browser].filter((w) => w > 0)
  if (!open.length) return { ...want, tree: want.tree && Math.max(MIN_TREE_WIDTH, Math.min(want.tree, area - MIN_CHAT_WIDTH)), stacked: false }

  const smallestTree = want.tree && Math.min(want.tree, MIN_TREE_WIDTH)
  const stacked = open.length === 2 && area - MIN_CHAT_WIDTH - smallestTree < 2 * MIN_SIDE_WIDTH
  const columns = stacked ? 1 : open.length
  const tree = want.tree && Math.max(smallestTree, Math.min(want.tree, area - MIN_CHAT_WIDTH - columns * MIN_SIDE_WIDTH))
  const room = area - MIN_CHAT_WIDTH - tree

  if (columns === 1) {
    // Stacked, the browser's width is the column's: the page needs it more than the terminal.
    const wanted = want.browser || want.terminal
    const width = room >= MIN_SIDE_WIDTH ? Math.max(MIN_SIDE_WIDTH, Math.min(wanted, room)) : Math.max(room, Math.round((area - tree) * NARROW_SHARE))
    return { tree, terminal: want.terminal && width, browser: want.browser && width, stacked }
  }
  const over = want.terminal + want.browser - room
  if (over <= 0) return { ...want, tree, stacked }
  // What each has above its smallest width goes down by the same share.
  const spare = want.terminal + want.browser - 2 * MIN_SIDE_WIDTH
  const terminal = Math.round(want.terminal - ((want.terminal - MIN_SIDE_WIDTH) * over) / spare)
  return { tree, terminal, browser: room - terminal, stacked }
}
