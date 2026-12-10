import { describe, expect, it } from 'vitest'
import { ancestorKeys, findNode, groupKey, moveBlock, nestProjects, projectsOf, type ProjectTreeNode } from './project-tree'

const p = (id: string, path: string) => ({ id, path })

/** The tree in lines: groups as `name/`, projects by id, two spaces a level. */
function lines(nodes: readonly ProjectTreeNode<{ id: string }>[], depth = 0): string[] {
  return nodes.flatMap((node) => [`${'  '.repeat(depth)}${node.kind === 'group' ? `${node.name}/` : node.project.id}`, ...lines(node.children, depth + 1)])
}

const W = 'C:\\Workspace\\FlowTech'

describe('nestProjects', () => {
  it('nests by folder: groups for folders without a project, subprojects in projects, the order the user gave', () => {
    const projects = [
      p('admin', `${W}\\Admin`),
      p('websites', `${W}\\Projekte\\WebSites`),
      p('floriano', `${W}\\Produkte\\floriano`),
      p('drw', `${W}\\Projekte\\DRW`),
      p('ortrud', `${W}\\Projekte\\WebSites\\ortrud`),
      p('karaoke', `${W}\\Produkte\\karaoke`),
      p('gora', `${W}\\projekte\\websites\\gora-osaznanie`),
      p('elsewhere', 'D:\\Anderes\\x'),
    ]
    expect(lines(nestProjects(projects, W))).toEqual([
      'admin',
      'Projekte/',
      '  websites',
      '    ortrud',
      '    gora',
      '  drw',
      'Produkte/',
      '  floriano',
      '  karaoke',
      'elsewhere',
    ])
  })

  it('shows a chain of groups as one', () => {
    expect(lines(nestProjects([p('a', `${W}\\Kunden\\2026\\a`), p('b', `${W}\\Kunden\\2026\\b`)], W))).toEqual(['Kunden/2026/', '  a', '  b'])
  })

  it('nests projects in projects without a folder of the separator, and keeps a flat list flat', () => {
    expect(lines(nestProjects([p('app', 'C:\\app'), p('lib', 'C:\\app\\packages\\lib'), p('x', 'C:\\x')], null))).toEqual(['app', '  packages/', '    lib', 'x'])
    expect(lines(nestProjects([p('a', `${W}\\a`), p('b', `${W}\\b`)], W))).toEqual(['a', 'b'])
  })

  it('lists a node with all below it, and finds a node with its siblings', () => {
    const tree = nestProjects([p('w', `${W}\\WebSites`), p('o', `${W}\\WebSites\\o`), p('a', `${W}\\Admin`)], W)
    expect(projectsOf(tree[0]!).map((x) => x.id)).toEqual(['w', 'o'])
    const found = findNode(tree, 'p:o')
    expect(found?.siblings.map((n) => n.key)).toEqual(['p:o'])
  })

  it('names the nodes that have to open for a project to show, the outermost first', () => {
    const tree = nestProjects([p('w', `${W}\\WebSites`), p('o', `${W}\\WebSites\\kunden\\o`), p('k', `${W}\\Produkte\\karaoke`), p('x', `${W}\\Produkte\\x`)], W)
    expect(ancestorKeys(tree, 'p:o')).toEqual(['p:w', groupKey(`${W}\\WebSites\\kunden`)])
    expect(ancestorKeys(tree, 'p:k')).toEqual([groupKey(`${W}\\Produkte`)])
    expect(ancestorKeys(tree, 'p:w')).toEqual([])
    expect(ancestorKeys(tree, 'p:none')).toEqual([])
  })
})

describe('moveBlock', () => {
  it('moves a node with its projects before another or after the last of a level', () => {
    const order = ['a', 'b', 'b1', 'c', 'd']
    expect(moveBlock(order, ['c'], { before: ['b', 'b1'] })).toEqual(['a', 'c', 'b', 'b1', 'd'])
    expect(moveBlock(order, ['b', 'b1'], { after: ['a', 'c', 'd'] })).toEqual(['a', 'c', 'd', 'b', 'b1'])
    expect(moveBlock(order, ['x'], { before: ['c'] })).toEqual(['a', 'b', 'b1', 'x', 'c', 'd'])
  })
})
