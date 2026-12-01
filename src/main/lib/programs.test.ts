import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ownProcesses, pickPrograms, type ProgramInfo } from './programs'

const folder = join(process.cwd(), 'projekt')
const program = (pid: number, name: string, parentPid: number | null, extra: Partial<ProgramInfo> = {}): ProgramInfo => ({ pid, name, parentPid, path: null, commandLine: null, ...extra })

const list: ProgramInfo[] = [
  program(100, 'Nexa.exe', 1),
  program(101, 'claude.exe', 100, { commandLine: `claude --cwd ${folder}` }),
  program(102, 'node.exe', 101, { commandLine: `node ${join(folder, 'server.js')}` }),
  program(200, 'Code.exe', 1, { path: join(folder, 'tools', 'Code.exe') }),
  program(300, 'node.exe', 1, { commandLine: `node ${join(folder, 'dev.js')}` }),
  program(400, 'svchost.exe', 1, { commandLine: `svchost ${folder}` }),
  program(500, 'notepad.exe', 1),
]

describe('ownProcesses', () => {
  it('takes Nexa and everything below it', () => {
    expect([...ownProcesses(list, 100)].sort()).toEqual([100, 101, 102])
  })
})

describe('pickPrograms', () => {
  it('finds the programs of a folder, not Nexa’s own or the system’s', () => {
    expect(pickPrograms(list, { folder }, 100).map((p) => p.pid)).toEqual([200, 300])
  })

  it('finds them by name and id', () => {
    expect(pickPrograms(list, { names: ['notepad'] }, 100).map((p) => p.pid)).toEqual([500])
    expect(pickPrograms(list, { names: ['NODE.EXE'] }, 100).map((p) => p.pid)).toEqual([300])
    expect(pickPrograms(list, { pids: [500, 101, 400] }, 100).map((p) => p.pid)).toEqual([500])
  })

  it('picks nothing without a filter', () => {
    expect(pickPrograms(list, {}, 100)).toEqual([])
  })
})
