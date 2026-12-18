import { describe, expect, it } from 'vitest'
import type { ToolItem } from './chat'
import { commandProgram, estimateTokens, sourceKey, sourcePath, toolPath } from './usage-sources'

describe('commandProgram', () => {
  it('finds the program past cd, variables and paths', () => {
    expect(commandProgram('cd src && npm run build')).toBe('npm')
    expect(commandProgram('FOO=1 git status')).toBe('git')
    expect(commandProgram('"C:\\Program Files\\nodejs\\node.exe" script.js')).toBe('node')
    expect(commandProgram('Get-ChildItem -Recurse')).toBe('Get-ChildItem')
  })

  it('skips PowerShell assignments', () => {
    expect(commandProgram("$paths = 'HKLM:\\SOFTWARE\\*'; Get-ItemProperty $paths")).toBe('Get-ItemProperty')
    expect(commandProgram('$env:DEBUG = "1"\nnpm test')).toBe('npm')
    expect(commandProgram('$files = Get-ChildItem -Recurse')).toBe('Get-ChildItem')
    expect(commandProgram("$paths = 'a','b'\n$items = foreach ($p in $paths) { try { Get-ItemProperty $p -ErrorAction Stop } catch {} }")).toBe('Get-ItemProperty')
  })

  it('names a command without a program', () => {
    expect(commandProgram(undefined)).toBe('Befehl')
    expect(commandProgram('$x = 1')).toBe('Befehl')
  })
})

describe('sources', () => {
  it('keeps paths through their keys', () => {
    expect(sourcePath(sourceKey(['tools', 'Browser', 'Snapshot']))).toEqual(['tools', 'Browser', 'Snapshot'])
  })

  it('estimates tokens of text', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('a'.repeat(360))).toBe(100)
  })
})

describe('toolPath', () => {
  it('reads the whole command, not the shortened line', () => {
    const script = "$paths = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'\n$items = foreach ($p in $paths) { Get-ItemProperty $p }"
    const item = { kind: 'tool', id: 't', ts: 0, tool: 'bash', name: 'PowerShell', title: 'Programme', status: 'done', detail: script.replace(/\n/g, ' ').slice(0, 40), input: { command: script } } as unknown as ToolItem
    expect(toolPath(item)).toEqual(['tools', 'PowerShell', 'Get-ItemProperty'])
  })
})
