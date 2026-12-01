import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { replaceFolder, trueCase } from './path-spelling'

describe('replaceFolder', () => {
  const from = 'C:\\Users\\flori\\mail-mcp'
  const to = 'D:\\Workspace\\mail-mcp'

  it('replaces the folder and paths in it, as the text writes them', () => {
    expect(replaceFolder(`--directory ${from}`, from, to)).toBe(`--directory ${to}`)
    expect(replaceFolder('--directory=c:/users/flori/mail-mcp/src', from, to)).toBe('--directory=D:/Workspace/mail-mcp/src')
    expect(replaceFolder('"C:\\\\Users\\\\flori\\\\mail-mcp\\\\run.py"', from, to)).toBe('"D:\\\\Workspace\\\\mail-mcp\\\\run.py"')
    expect(replaceFolder(`${from};${from}\\b`, from, to)).toBe(`${to};${to}\\b`)
  })

  it('leaves folders that only begin alike, and paths that only end alike', () => {
    expect(replaceFolder(`${from}-alt`, from, to)).toBe(`${from}-alt`)
    expect(replaceFolder(`${from}.bak\\x`, from, to)).toBe(`${from}.bak\\x`)
    expect(replaceFolder('/mnt/home/me/app', '/home/me/app', '/srv/app')).toBe('/mnt/home/me/app')
    expect(replaceFolder('cd /home/me/app && ls /home/me/App', '/home/me/app', '/srv/app')).toBe('cd /srv/app && ls /home/me/App')
  })
})

describe('trueCase', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'nexa-spelling-'))
    mkdirSync(join(root, 'Kunden', 'vogelperspektive'), { recursive: true })
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('spells the folders as the disk does, the rest as given', async () => {
    expect(await trueCase(join(root, 'kunden', 'Vogelperspektive', 'Neu'), 'win32')).toBe(join(root, 'Kunden', 'vogelperspektive', 'Neu'))
    expect(await trueCase(join(root, 'kunden'), 'linux')).toBe(join(root, 'kunden'))
  })

  it.runIf(process.platform === 'win32')('writes the drive letter upper case', async () => {
    const lower = root.charAt(0).toLowerCase() + root.slice(1)
    expect((await trueCase(lower)).charAt(0)).toBe(root.charAt(0).toUpperCase())
  })

  it.runIf(process.platform === 'win32')('goes on past a short 8.3 name, which no folder lists', { timeout: 30_000 }, async () => {
    const long = join(root, 'Langer Ordnername')
    mkdirSync(join(long, 'Kunden'), { recursive: true })
    const script = `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${long.replaceAll("'", "''")}').ShortPath`
    const short = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true }).trim()
    // A drive without short names: nothing to show.
    if (!short || short === long) return
    expect(await trueCase(join(short, 'kunden'))).toBe(join(short, 'Kunden'))
  })
})
