import { childFolder, folderKey, inFolder, pathSegments, subfolderSegments } from './folders'

/**
 * The projects of a separator as a tree of their folders, as the sidebar shows them with „Projekte nach
 * Ordnern verschachteln“: a project in the folder of another is its subproject, folders between the
 * separator's folder (or a project's) and a project that are no project themselves are groups
 * (`Produkte\`), and projects outside of the separator's folder stand at the end. Nothing of it is
 * saved: the folders tell it. The order within a level is the user's (the separator's list), a group
 * standing where the first of its projects does.
 */

export interface ProjectGroupNode<P> {
  kind: 'group'
  /** Unique in the tree: its folder. */
  key: string
  path: string
  /** Its folder's name; `a/b` for a group with nothing in it but the group `b`. */
  name: string
  children: ProjectTreeNode<P>[]
}

export interface ProjectLeafNode<P> {
  kind: 'project'
  key: string
  project: P
  /** Its subprojects, and groups of them. */
  children: ProjectTreeNode<P>[]
}

export type ProjectTreeNode<P> = ProjectGroupNode<P> | ProjectLeafNode<P>

interface Nestable {
  id: string
  path: string
}

export const groupKey = (path: string) => `g:${folderKey(path)}`
export const projectKey = (id: string) => `p:${id}`

const depthOf = (path: string) => pathSegments(folderKey(path)).length

/**
 * The tree of `projects` (in the separator's order) below `base`, the separator's folder (null: none,
 * only projects in projects nest then). A project in `base` itself belongs at the top of the separator
 * and is left to the caller.
 */
export function nestProjects<P extends Nestable>(projects: readonly P[], base: string | null): ProjectTreeNode<P>[] {
  const rank = new Map(projects.map((p, i) => [p.id, i]))
  const nodes = new Map(projects.map((p): [string, ProjectLeafNode<P>] => [p.id, { kind: 'project', key: projectKey(p.id), project: p, children: [] }]))
  const top: ProjectTreeNode<P>[] = []
  const outside: ProjectTreeNode<P>[] = []
  const groups = new Map<string, ProjectGroupNode<P>>()

  for (const project of projects) {
    // The closest project around it, not one of the same folder.
    let parent: P | undefined
    for (const other of projects) {
      if (other === project || folderKey(other.path) === folderKey(project.path) || !inFolder(project.path, other.path)) continue
      if (!parent || depthOf(other.path) > depthOf(parent.path)) parent = other
    }
    const anchor = parent ? parent.path : base && inFolder(project.path, base) ? base : null
    let list = parent ? nodes.get(parent.id)!.children : anchor ? top : base ? outside : top
    if (anchor) {
      // The folders in between, each a group of its own (`Produkte\`).
      const between = subfolderSegments(project.path, anchor).slice(0, -1)
      let at = anchor
      for (const name of between) {
        at = childFolder(at, name)
        const key = groupKey(at)
        let group = groups.get(key)
        if (!group) {
          group = { kind: 'group', key, path: at, name, children: [] }
          groups.set(key, group)
          list.push(group)
        }
        list = group.children
      }
    }
    list.push(nodes.get(project.id)!)
  }

  /** Where a node stands: a project where it is listed, a group where its first project is. */
  const first = (node: ProjectTreeNode<P>): number =>
    node.kind === 'project' ? rank.get(node.project.id)! : Math.min(Infinity, ...node.children.map(first))
  const finish = (list: ProjectTreeNode<P>[]): ProjectTreeNode<P>[] =>
    list
      .map((node) => {
        node.children = finish(node.children)
        return node.kind === 'group' ? compact(node) : node
      })
      .sort((a, b) => first(a) - first(b))
  return [...finish(top), ...finish(outside)]
}

/** A group with nothing but one group in it shows as one: `Kunden/2026`. */
function compact<P>(group: ProjectGroupNode<P>): ProjectGroupNode<P> {
  let current = group
  let name = group.name
  while (current.children.length === 1 && current.children[0]!.kind === 'group') {
    current = current.children[0] as ProjectGroupNode<P>
    name = `${name}/${current.name}`
  }
  return current === group ? group : { ...current, name }
}

/** The projects of a node and of all below it: the project first, then its subprojects in their order. */
export function projectsOf<P>(node: ProjectTreeNode<P>): P[] {
  return [...(node.kind === 'project' ? [node.project] : []), ...node.children.flatMap((child) => projectsOf(child))]
}

/** The node with `key` in the tree, and the list it stands in. */
export function findNode<P>(nodes: readonly ProjectTreeNode<P>[], key: string): { node: ProjectTreeNode<P>; siblings: readonly ProjectTreeNode<P>[] } | null {
  for (const node of nodes) {
    if (node.key === key) return { node, siblings: nodes }
    const below = findNode(node.children, key)
    if (below) return below
  }
  return null
}

/** The keys of the nodes around the node `key`, the outermost first: what has to open for it to show. */
export function ancestorKeys<P>(nodes: readonly ProjectTreeNode<P>[], key: string): string[] {
  for (const node of nodes) {
    if (node.key === key) return []
    const below = ancestorKeys(node.children, key)
    if (below.length || node.children.some((child) => child.key === key)) return [node.key, ...below]
  }
  return []
}

/**
 * The order of a separator's projects (`order`, their ids) with the projects of `block` (a node with all
 * below it) moved right before those of `anchor` (the node it is dropped before; its projects' first
 * place), or after the last of `after` (dropped at the end of a level: the projects of the level).
 * Projects of the block that `order` lacks (from another separator) come along.
 */
export function moveBlock(order: readonly string[], block: readonly string[], target: { before: readonly string[] } | { after: readonly string[] }): string[] {
  const moving = new Set(block)
  const rest = order.filter((id) => !moving.has(id))
  const places = ('before' in target ? target.before : target.after).map((id) => rest.indexOf(id)).filter((i) => i >= 0)
  const at = !places.length ? rest.length : 'before' in target ? Math.min(...places) : Math.max(...places) + 1
  rest.splice(at, 0, ...block)
  return rest
}
