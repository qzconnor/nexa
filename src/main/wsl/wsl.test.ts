import { describe, expect, it } from 'vitest'
import { forwardedEnv, parseDistroList, parseProbe, wslLaunch, wslShellLaunch, type WslDistro } from './wsl'

const distro: WslDistro = {
  distro: 'Ubuntu',
  home: '/home/me',
  shell: '/usr/bin/zsh',
  mountRoot: '/mnt/',
  path: '/home/me/.local/bin:/usr/bin:/mnt/c/Windows',
  clis: { claude: '/home/me/.local/bin/claude' },
  at: 0,
}

describe('parseProbe', () => {
  it('reads home, shell, mount root, PATH and the CLIs found', () => {
    const out = ['bash: no job control in this shell', 'home=/home/me', 'shell=/usr/bin/zsh', 'mount=/mnt/', 'path=/a:/b', 'cli.claude=/a/claude', 'cli.codex=', 'cli.agy='].join('\n')
    expect(parseProbe('Ubuntu', out, 5)).toEqual({ distro: 'Ubuntu', home: '/home/me', shell: '/usr/bin/zsh', mountRoot: '/mnt/', path: '/a:/b', clis: { claude: '/a/claude' }, at: 5 })
  })

  it('adds the slash to a mount root without one and is null without an answer', () => {
    expect(parseProbe('U', 'home=/root\npath=/bin\nmount=/', 1)?.mountRoot).toBe('/')
    expect(parseProbe('U', 'home=/root\npath=/bin\nmount=', 1)?.mountRoot).toBe('/mnt/')
    expect(parseProbe('U', 'Der Distribution wurde nicht gefunden.')).toBeNull()
  })
})

describe('parseDistroList', () => {
  it('takes names, the default and the version, without Docker Desktop’s', () => {
    const out = ['  NAME              STATE           VERSION', '* Ubuntu            Running         2', '  docker-desktop    Stopped         2', '  Legacy            Stopped         1', ''].join('\r\n')
    expect(parseDistroList(out)).toEqual([
      { name: 'Ubuntu', isDefault: true, version: 2 },
      { name: 'Legacy', isDefault: false, version: 1 },
    ])
  })

  it('reads the UTF-16 output of an older wsl.exe as well', () => {
    const out = Buffer.from('  NAME STATE VERSION\r\n* Ubuntu Running 2\r\n', 'utf16le').toString('latin1')
    expect(parseDistroList(out)).toEqual([{ name: 'Ubuntu', isDefault: true, version: 2 }])
  })
})

describe('forwardedEnv', () => {
  const base = { PATH: 'C:\\Windows', APPDATA: 'C:\\Users\\me\\AppData\\Roaming', CLAUDE_CONFIG_DIR: 'C:\\c' }

  it('hands in what Nexa set or changed, and what must always go, but not Windows’ own', () => {
    const env = { ...base, CLAUDE_CODE_ENTRYPOINT: 'sdk-ts', PATH: 'C:\\other', 'ProgramFiles(x86)': 'C:\\P' }
    expect(forwardedEnv(env, ['claude_config_dir'], base)).toEqual({ CLAUDE_CODE_ENTRYPOINT: 'sdk-ts', CLAUDE_CONFIG_DIR: 'C:\\c' })
  })
})

describe('wslLaunch', () => {
  it('starts the CLI through wsl.exe in the folder, with the login PATH and its variables in WSLENV', () => {
    const env = { ...process.env, CLAUDE_CONFIG_DIR: 'C:\\Users\\me\\.claude', CLAUDE_CODE_OAUTH_TOKEN: 'secret' } as Record<string, string>
    const launch = wslLaunch(distro, '/home/me/app', '/home/me/.local/bin/claude', ['-p', '--mcp-config', '{"a":"b c"}'], env)
    expect(launch.file).toMatch(/wsl\.exe$/i)
    expect(launch.args).toEqual(['-d', 'Ubuntu', '--cd', '/home/me/app', '--exec', '/usr/bin/env', `PATH=${distro.path}`, '/home/me/.local/bin/claude', '-p', '--mcp-config', '{"a":"b c"}'])
    // The token travels in the environment, never on a command line; the folder is translated.
    expect(launch.args.join(' ')).not.toContain('secret')
    expect(launch.env.WSLENV?.split(':')).toEqual(expect.arrayContaining(['CLAUDE_CONFIG_DIR/p', 'CLAUDE_CODE_OAUTH_TOKEN/u']))
    expect(launch.env.WSL_UTF8).toBe('1')
  })

  it('keeps a WSLENV the user has', () => {
    const env = { ...process.env, WSLENV: 'USERPROFILE/p', NEXA_X: '1' } as Record<string, string>
    expect(wslLaunch(distro, '/', '/bin/x', [], env).env.WSLENV).toBe('USERPROFILE/p:NEXA_X/u')
  })
})

describe('wslShellLaunch', () => {
  it('runs a `!` command whole in the login shell of the distribution', () => {
    const launch = wslShellLaunch(distro, '/home/me/app', 'ls -la "$HOME" | head')
    expect(launch.name).toBe('zsh (WSL)')
    expect(launch.args.slice(-3)).toEqual(['/usr/bin/zsh', '-c', 'ls -la "$HOME" | head'])
  })
})
