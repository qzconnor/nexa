import { inject, provide, type InjectionKey } from 'vue'

/**
 * Dragging projects and groups of projects in the sidebar's tree (SidebarTree, „Projekte nach Ordnern
 * verschachteln“): the folders say where a project stands, so it moves only among the nodes beside it,
 * or to the top level of another separator. SidebarTree owns the state and does the drop; the nodes
 * (SidebarProjectNode) report where the pointer is.
 */
export interface ProjectNodeDrag {
  /** A node of the separator `section` starts to move; `parent`: the node it stands in (null: the separator). */
  start(event: DragEvent, section: string, key: string, parent: string | null): void
  end(): void
  /** Over the node `index` of `siblings`, which stand in `parent`. */
  over(event: DragEvent, section: string, parent: string | null, siblings: readonly { key: string }[], index: number): void
  isDragging(key: string): boolean
  /** Whether the drop line shows before the node `key` of the level `parent` (null `key`: at its end). */
  lineBefore(section: string, parent: string | null, key: string | null): boolean
}

const KEY: InjectionKey<ProjectNodeDrag> = Symbol('project-node-drag')

export function provideProjectNodeDrag(drag: ProjectNodeDrag): void {
  provide(KEY, drag)
}

export function useProjectNodeDrag(): ProjectNodeDrag {
  const drag = inject(KEY, null)
  if (!drag) throw new Error('useProjectNodeDrag outside of SidebarTree')
  return drag
}
