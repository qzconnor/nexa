import {
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@/components/ui/context-menu'
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'

/** A menu opened by a button (`dropdown`) or by a right-click (`context`): reka keeps the two apart. */
export type MenuKind = 'dropdown' | 'context'

const DROPDOWN = {
  Group: DropdownMenuGroup,
  Item: DropdownMenuItem,
  Label: DropdownMenuLabel,
  Separator: DropdownMenuSeparator,
  Shortcut: DropdownMenuShortcut,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  /** A long submenu scrolls within the room the window leaves it. */
  subHeight: 'max-h-[min(24rem,var(--reka-dropdown-menu-content-available-height))]',
}

const CONTEXT = {
  Group: ContextMenuGroup,
  Item: ContextMenuItem,
  Label: ContextMenuLabel,
  Separator: ContextMenuSeparator,
  Shortcut: ContextMenuShortcut,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
  subHeight: 'max-h-[min(24rem,var(--reka-context-menu-content-available-height))]',
}

/** The parts of a menu of that kind, for items that show in either (ChatMenuItems, SessionMoveMenu). */
export function menuParts(kind: MenuKind): typeof DROPDOWN | typeof CONTEXT {
  return kind === 'dropdown' ? DROPDOWN : CONTEXT
}
