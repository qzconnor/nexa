import { describe, expect, it } from 'vitest'
import type { Project, SessionMeta } from '@shared/types'
import { groupByTime } from './recent-chats'
import { recentProjects } from './recent-projects'

const now = new Date(2026, 11, 28, 10).getTime()
const at = (day: number, hour = 12) => ({ meta: { updatedAt: new Date(2026, 11, day, hour).getTime() } })

describe('groupByTime', () => {
  it('goes by calendar days, then by stretches, without empty groups', () => {
    const rows = [at(28, 0), at(27, 23), at(27, 1), at(22), at(5), { meta: { updatedAt: new Date(2026, 5, 1).getTime() } }]
    expect(groupByTime(rows, now).map((g) => [g.span, g.rows.length])).toEqual([
      ['Heute', 1],
      ['Gestern', 2],
      ['Letzte 7 Tage', 1],
      ['Letzte 30 Tage', 1],
      ['Älter', 1],
    ])
    expect(groupByTime([at(28)], now).map((g) => g.span)).toEqual(['Heute'])
    expect(groupByTime([], now)).toEqual([])
  })
})

describe('recentProjects', () => {
  const project = (id: string, createdAt: number) => ({ id, createdAt }) as Project
  const chat = (projectId: string, updatedAt: number, archived = false) => ({ projectId, updatedAt, archived }) as SessionMeta

  it('sorts by the latest chat, by when it was added without one, and ignores the archive', () => {
    const list = recentProjects([project('a', 1), project('b', 2), project('c', 50)], [chat('a', 100), chat('b', 10), chat('b', 999, true)], 5)
    expect(list.map((r) => r.project.id)).toEqual(['a', 'c', 'b'])
    expect(recentProjects([project('a', 1), project('b', 2)], [], 1)).toHaveLength(1)
  })
})
