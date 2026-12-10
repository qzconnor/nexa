import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sectionIdOf } from '@shared/sections'
import { ProjectService } from './project-service'

let root: string
let service: ProjectService

/** A folder in the test's folder, there on disk. */
function folder(...parts: string[]): string {
  const path = join(root, 'ws', ...parts)
  mkdirSync(path, { recursive: true })
  return path
}

const names = (sectionId: string) => service.list().filter((p) => sectionIdOf(p, service.sections()) === sectionId).map((p) => p.name)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexa-projects-'))
  mkdirSync(join(root, 'data'))
  service = new ProjectService(join(root, 'data'))
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('ProjectService', () => {
  it('puts a new project in the folder of another under that one’s separator, unless a separator stands closer', async () => {
    const kunden = await service.createSection({ name: 'Kunden' })
    const app = await service.create({ path: folder('app'), sectionId: kunden.id })
    const web = await service.create({ path: folder('app', 'web') })
    expect(sectionIdOf(web, service.sections())).toBe(kunden.id)

    const packages = await service.createSection({ path: folder('app', 'packages') })
    const core = await service.create({ path: folder('app', 'packages', 'core') })
    expect(sectionIdOf(core, service.sections())).toBe(packages.id)
    expect(sectionIdOf(app, service.sections())).toBe(kunden.id)
  })

  it('gathers under a new separator the projects of its folder from a more general one', async () => {
    const flowtech = await service.createSection({ path: folder() })
    await service.create({ path: folder('Produkte', 'karaoke'), sectionId: flowtech.id })
    await service.create({ path: folder('Admin'), sectionId: flowtech.id })
    const other = await service.createSection({ name: 'Andere' })
    await service.create({ path: folder('Produkte', 'x'), sectionId: other.id })

    const produkte = await service.createSection({ path: folder('Produkte') })
    await service.gather(produkte.id)
    expect(names(produkte.id)).toEqual(['karaoke'])
    expect(names(flowtech.id)).toEqual(['Admin'])
    // Put by the user under a separator without a folder: stays there.
    expect(names(other.id)).toEqual(['x'])
  })

  it('places a project first, last or after another, also under another separator', async () => {
    const a = await service.create({ path: folder('a') })
    const b = await service.create({ path: folder('b') })
    const c = await service.create({ path: folder('c') })
    expect(names('default')).toEqual(['c', 'b', 'a'])
    await service.place(c.id, { position: 'last' })
    expect(names('default')).toEqual(['b', 'a', 'c'])
    await service.place(b.id, { after: a.id })
    expect(names('default')).toEqual(['a', 'b', 'c'])
    await service.place(a.id, { position: 'first' })
    expect(names('default')).toEqual(['a', 'b', 'c'])

    const other = await service.createSection({ name: 'Andere' })
    const d = await service.create({ path: folder('d'), sectionId: other.id })
    await service.place(d.id, { after: a.id })
    expect(names('default')).toEqual(['a', 'd', 'b', 'c'])
    await expect(service.place(d.id, { sectionId: other.id, after: b.id })).rejects.toThrow('anderen Trenner')
  })
})
