import { describe, expect, it } from 'vitest'
import type { ChatItem, ToolItem } from '@shared/chat'
import { cliFolder, itemOnHost } from './wsl-run'

const ubuntu = { distro: 'Ubuntu', mountRoot: '/mnt/' }
const tool = (patch: Partial<ToolItem>): ToolItem => ({
  kind: 'tool',
  id: 't',
  ts: 0,
  provider: 'claude',
  parentId: null,
  tool: 'edit',
  name: 'Edit',
  title: 'Datei bearbeiten',
  status: 'done',
  startedAt: 0,
  ...patch,
})

describe('itemOnHost', () => {
  it('gives a tool’s file, its detail and its changes as Windows reaches them', () => {
    const item = tool({
      detail: '/home/me/app/src/a.ts',
      input: { file_path: '/home/me/app/src/a.ts', old_string: '/home/x' },
      changes: [{ path: '/home/me/app/src/a.ts', type: 'update' }, { path: '/mnt/c/tmp/b.txt', type: 'add', movePath: '/home/me/c.txt' }],
    })
    expect(itemOnHost(item, ubuntu)).toEqual({
      ...item,
      detail: '\\\\wsl.localhost\\Ubuntu\\home\\me\\app\\src\\a.ts',
      input: { file_path: '\\\\wsl.localhost\\Ubuntu\\home\\me\\app\\src\\a.ts', old_string: '/home/x' },
      changes: [
        { path: '\\\\wsl.localhost\\Ubuntu\\home\\me\\app\\src\\a.ts', type: 'update' },
        { path: 'C:\\tmp\\b.txt', type: 'add', movePath: '\\\\wsl.localhost\\Ubuntu\\home\\me\\c.txt' },
      ],
    })
  })

  it('leaves commands, relative paths and other items as they are', () => {
    const bash = tool({ tool: 'bash', name: 'Bash', detail: '/usr/bin/make test', input: { command: '/usr/bin/make test' } })
    expect(itemOnHost(bash, ubuntu)).toEqual(bash)
    const relative = tool({ input: { file_path: 'src/a.ts' }, detail: 'src/a.ts' })
    expect(itemOnHost(relative, ubuntu)).toEqual(relative)
    const text: ChatItem = { kind: 'assistant', id: 'a', ts: 0, provider: 'claude', parentId: null, text: '/home/me' } as ChatItem
    expect(itemOnHost(text, ubuntu)).toBe(text)
  })

  it('is the same on a second pass (a tool reported again)', () => {
    const once = itemOnHost(tool({ detail: '/home/me/a', input: { path: '/home/me/a' } }), ubuntu)
    expect(itemOnHost(once, ubuntu)).toEqual(once)
  })
})

describe('cliFolder', () => {
  it('names a WSL folder by its Linux path', () => {
    expect(cliFolder('\\\\wsl.localhost\\Ubuntu\\home\\me\\app')).toBe('/home/me/app')
    expect(cliFolder('F:\\Projekte')).toBe('F:\\Projekte')
  })
})
