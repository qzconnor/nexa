import { describe, expect, it } from 'vitest'
import type { Project, SessionMeta } from '@shared/types'
import {
  archivedChats,
  chatsIn,
  foldersOf,
  isQuiet,
  movePinned,
  orderPinned,
  pinnedChats,
  projectEntries,
  projectTree,
  QUIET_MS,
  withoutQuiet,
  type CachedEntry,
} from './session-tree'

const meta = (id: string, updatedAt: number, cwd?: string, pinned?: boolean): SessionMeta => ({
  id,
  projectId: 'p',
  title: id,
  titleSource: 'auto',
  provider: 'claude',
  model: '',
  effort: '',
  permissionMode: 'ask',
  createdAt: 0,
  updatedAt,
  cli: {},
  ...(cwd ? { cwd } : {}),
  ...(pinned ? { pinned } : {}),
})

describe('archivedChats', () => {
  it('takes the archived ones of the projects shown', () => {
    const chats = [meta('a', 1), { ...meta('b', 2), archived: true }, { ...meta('c', 3), archived: true, projectId: 'gone' }]
    expect(archivedChats(chats, new Set(['p'])).map((m) => m.id)).toEqual(['b'])
  })
})

describe('quiet projects', () => {
  const now = QUIET_MS * 10
  const entry = (createdAt: number, ...updated: number[]) => {
    const project: Project = { id: 'p', name: 'p', path: '/p', createdAt, updatedAt: 0 }
    return { project, count: updated.length, tree: projectTree('p', '/p', updated.map((at, i) => meta(`${i}`, at))) }
  }

  it('are those nothing happened in for long, new ones without a chat not among them', () => {
    expect(isQuiet(entry(0, 1, 2), now)).toBe(true)
    expect(isQuiet(entry(0), now)).toBe(true)
    expect(isQuiet(entry(0, 1, now - 5), now)).toBe(false)
    expect(isQuiet(entry(now - 5), now)).toBe(false)
  })

  it('fold away from three on, in the order of the rest', () => {
    const quiet = (n: number) => n < 10
    expect(withoutQuiet([1, 20, 2, 30, 3], quiet, false)).toEqual({ shown: [20, 30], quiet: [1, 2, 3] })
    expect(withoutQuiet([1, 20, 2], quiet, false)).toEqual({ shown: [1, 20, 2], quiet: [] })
  })

  it('stay where nothing else would be left', () => {
    expect(withoutQuiet([1, 2, 3], () => true, false).shown).toEqual([1, 2, 3])
    expect(withoutQuiet([1, 2, 3], () => true, true).shown).toEqual([])
  })
})

describe('projectTree', () => {
  it('puts chats into the folders they work in, level by level', () => {
    const tree = projectTree('p', 'F:\\Projekte\\Apps', [
      meta('own', 5),
      meta('pinned', 1, undefined, true),
      meta('nexa', 30, 'F:\\Projekte\\Apps\\nexa'),
      meta('nexa-src', 40, 'f:/projekte/apps/nexa/src'),
      meta('deep', 10, 'F:\\Projekte\\Apps\\cm\\packages\\core'),
      meta('outside', 3, 'D:\\Anderswo'),
    ])
    expect(tree.sessions.map((s) => s.id)).toEqual(['pinned', 'own', 'outside'])
    expect(tree.folders.map((f) => [f.name, f.count, f.updatedAt, f.path])).toEqual([
      ['nexa', 2, 40, 'F:\\Projekte\\Apps\\nexa'],
      ['cm/packages/core', 1, 10, 'F:\\Projekte\\Apps\\cm\\packages\\core'],
    ])
    const [nexa] = tree.folders
    expect(nexa!.sessions.map((s) => s.id)).toEqual(['nexa'])
    expect(nexa!.folders.map((f) => [f.name, f.sessions.map((s) => s.id)])).toEqual([['src', ['nexa-src']]])
    expect(foldersOf(tree, 'nexa-src')).toEqual([nexa!.id, nexa!.folders[0]!.id])
    expect(foldersOf(tree, 'own')).toEqual([])
    // What a folded project or folder sums up: its chats and those below.
    expect(chatsIn(tree).map((s) => s.id).sort()).toEqual(['deep', 'nexa', 'nexa-src', 'outside', 'own', 'pinned'])
    expect(chatsIn(nexa!).map((s) => s.id)).toEqual(['nexa', 'nexa-src'])
  })

  it('shows a worktree as one level by its name', () => {
    const tree = projectTree('p', 'F:\\Code\\app', [
      meta('login', 30, 'F:\\Code\\app\\.claude\\worktrees\\login'),
      meta('login-src', 20, 'F:\\Code\\app\\.claude\\worktrees\\login\\src'),
      meta('fix', 10, 'F:\\Code\\app\\.claude\\worktrees\\fix\\src'),
      meta('config', 5, 'F:\\Code\\app\\.claude'),
    ])
    expect(tree.folders.map((f) => [f.name, f.worktree, f.path])).toEqual([
      ['login', true, 'F:\\Code\\app\\.claude\\worktrees\\login'],
      ['fix/src', true, 'F:\\Code\\app\\.claude\\worktrees\\fix\\src'],
      ['.claude', false, 'F:\\Code\\app\\.claude'],
    ])
    expect(tree.folders[0]!.folders.map((f) => [f.name, f.worktree])).toEqual([['src', false]])
  })
})

describe('helpers', () => {
  const helper = (id: string, of: string, createdAt: number, cwd?: string): SessionMeta => ({ ...meta(id, createdAt, cwd), createdAt, helper: { of } })
  const FOLDER = 'F:\\p\\sub'
  const tree = projectTree('p', 'F:\\p', [meta('boss', 5, FOLDER), helper('h2', 'boss', 2), helper('h1', 'boss', 1, 'F:\\p\\.claude\\worktrees\\x'), helper('lost', 'gone', 3), meta('other', 1)])

  it('stand below their coordinator, wherever they work, and count with it', () => {
    expect(tree.folders).toHaveLength(1)
    expect(tree.folders[0]).toMatchObject({ count: 3, sessions: [{ id: 'boss' }] })
    expect(tree.helpers.get('boss')!.map((h) => h.id)).toEqual(['h1', 'h2'])
    expect(chatsIn(tree).map((s) => s.id).sort()).toEqual(['boss', 'h1', 'h2', 'lost', 'other'])
  })

  it('are chats like any other without their coordinator', () => {
    expect(tree.sessions.map((s) => s.id)).toEqual(['lost', 'other'])
  })

  it('open the folder of their coordinator when they are shown', () => {
    expect(foldersOf(tree, 'h1')).toEqual([tree.folders[0]!.id])
  })
})

describe('projectEntries', () => {
  const project = (id: string) => ({ id, name: id, path: `F:\\${id}` }) as Project
  const chat = (id: string, projectId: string, archived = false) => ({ ...meta(id, 1), projectId, archived })

  it('gives every project its chats, without archived ones and those not to show', () => {
    const chats = [chat('a', 'p'), chat('b', 'q'), chat('c', 'p'), chat('d', 'p', true), chat('e', 'gone')]
    const all = projectEntries([project('p'), project('q'), project('r')], chats, null, new Map())
    expect(all.map((e) => [e.project.id, e.count])).toEqual([['p', 2], ['q', 1], ['r', 0]])
    expect(projectEntries([project('p')], chats, (m) => m.id === 'c', new Map())[0]!.tree.sessions.map((m) => m.id)).toEqual(['c'])
  })

  it('answers with the same entry while nothing in the project changed', () => {
    const cache = new Map<string, CachedEntry>()
    const projects = [project('p'), project('q')]
    const chats = [chat('a', 'p'), chat('b', 'q')]
    const first = projectEntries(projects, chats, null, cache)
    const second = projectEntries(projects, [chats[0]!, { ...chats[1]!, title: 'neu' }], null, cache)
    expect(second[0]).toBe(first[0])
    expect(second[1]).not.toBe(first[1])
    expect(second[1]!.tree.sessions[0]!.title).toBe('neu')
    // Its folder moved: the tree is another one.
    projects[0]!.path = 'F:\\anders'
    expect(projectEntries(projects, chats, null, cache)[0]).not.toBe(first[0])
    projectEntries([projects[1]!], chats, null, cache)
    expect([...cache.keys()]).toEqual(['q'])
  })
})

describe('pinnedChats', () => {
  it('lists the pinned chats of the shown projects, the latest first', () => {
    const chats = [
      meta('old', 1, undefined, true),
      meta('loose', 50),
      meta('new', 20, 'F:\Projekte\Apps\nexa', true),
      { ...meta('archived', 30, undefined, true), archived: true },
      { ...meta('elsewhere', 40, undefined, true), projectId: 'gone' },
    ]
    expect(pinnedChats(chats, new Set(['p'])).map((s) => s.id)).toEqual(['new', 'old'])
  })
})

const row = (key: string, updatedAt: number) => ({ key, meta: meta(key, updatedAt) })

describe('orderPinned', () => {
  it('keeps the dragged order and puts chats pinned since on top, the latest first', () => {
    const rows = [row(':a', 1), row('laptop:b', 2), row(':new', 5), row(':newer', 9), row(':c', 3)]
    expect(orderPinned(rows, ['laptop:b', ':gone', ':c', ':a']).map((r) => r.key)).toEqual([':newer', ':new', 'laptop:b', ':c', ':a'])
  })

  it('shows the latest first while nothing was dragged', () => {
    expect(orderPinned([row(':a', 1), row(':b', 2)], []).map((r) => r.key)).toEqual([':b', ':a'])
  })
})

describe('movePinned', () => {
  const all = () => true

  it('moves a chat before another one or to the end', () => {
    expect(movePinned([], [':a', ':b', ':c'], ':c', ':a', all)).toEqual([':c', ':a', ':b'])
    expect(movePinned([], [':a', ':b', ':c'], ':a', null, all)).toEqual([':b', ':c', ':a'])
  })

  it('keeps the chats of a device not loaded behind the one they followed', () => {
    const order = ['off:x', ':a', 'off:y', ':b', ':c']
    expect(movePinned(order, [':a', ':b', ':c'], ':c', ':a', all)).toEqual(['off:x', ':c', ':a', 'off:y', ':b'])
  })

  it('does not take them along with the chat they followed', () => {
    expect(movePinned([':a', 'off:y', ':b'], [':a', ':b'], ':a', null, all)).toEqual(['off:y', ':b', ':a'])
  })

  it('drops what `keep` refuses: chats of loaded devices that are gone or let go', () => {
    const keep = (key: string) => key.startsWith('off:')
    expect(movePinned([':gone', 'off:x', ':a', ':b'], [':a', ':b'], ':b', ':a', keep)).toEqual(['off:x', ':b', ':a'])
  })
})
