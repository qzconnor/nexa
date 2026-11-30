import { describe, expect, it } from 'vitest'
import { environmentLabel, isWslPath, toLinuxPath, toWindowsPath, wslLocation, wslUncPath } from './wsl'

const ubuntu = { distro: 'Ubuntu', mountRoot: '/mnt/' }

describe('wslLocation', () => {
  it('reads both spellings of a distribution folder, with either slash', () => {
    expect(wslLocation('\\\\wsl.localhost\\Ubuntu\\home\\me\\app')).toEqual({ distro: 'Ubuntu', path: '/home/me/app' })
    expect(wslLocation('\\\\wsl$\\Ubuntu-24.04\\home\\me\\')).toEqual({ distro: 'Ubuntu-24.04', path: '/home/me' })
    expect(wslLocation('//wsl.localhost/Debian/srv')).toEqual({ distro: 'Debian', path: '/srv' })
    expect(wslLocation('\\\\WSL.LOCALHOST\\Ubuntu')).toEqual({ distro: 'Ubuntu', path: '/' })
  })

  it('is null for every other path', () => {
    for (const path of ['C:\\Users\\me', '\\\\server\\share\\x', '/home/me', 'relative\\x', '\\\\wsl.localhostx\\Ubuntu\\x']) {
      expect(wslLocation(path)).toBeNull()
      expect(isWslPath(path)).toBe(false)
    }
  })
})

describe('paths between Windows and a distribution', () => {
  it('writes a Linux path as Windows reaches it', () => {
    expect(wslUncPath('Ubuntu', '/home/me/app')).toBe('\\\\wsl.localhost\\Ubuntu\\home\\me\\app')
    expect(wslUncPath('Ubuntu', '/')).toBe('\\\\wsl.localhost\\Ubuntu\\')
  })

  it('takes a drive under the mount root and a folder of the same distribution by its path', () => {
    expect(toLinuxPath('C:\\Users\\me\\AppData\\Roaming\\Nexa\\attachments\\a.png', ubuntu)).toBe('/mnt/c/Users/me/AppData/Roaming/Nexa/attachments/a.png')
    expect(toLinuxPath('D:\\', ubuntu)).toBe('/mnt/d')
    expect(toLinuxPath('\\\\wsl.localhost\\ubuntu\\home\\me', ubuntu)).toBe('/home/me')
    expect(toLinuxPath('C:\\x', { distro: 'Ubuntu', mountRoot: '/' })).toBe('/c/x')
  })

  it('has no Linux path for another distribution, a share or a relative path', () => {
    expect(toLinuxPath('\\\\wsl.localhost\\Debian\\home', ubuntu)).toBeNull()
    expect(toLinuxPath('\\\\server\\share', ubuntu)).toBeNull()
    expect(toLinuxPath('src\\a.ts', ubuntu)).toBeNull()
  })

  it('gives the CLI’s paths back as Windows paths, a drive’s as the drive', () => {
    expect(toWindowsPath('/home/me/app/src/a.ts', ubuntu)).toBe('\\\\wsl.localhost\\Ubuntu\\home\\me\\app\\src\\a.ts')
    expect(toWindowsPath('/mnt/c/Users/me/x.txt', ubuntu)).toBe('C:\\Users\\me\\x.txt')
    expect(toWindowsPath('/mnt/wsl/shared', ubuntu)).toBe('\\\\wsl.localhost\\Ubuntu\\mnt\\wsl\\shared')
  })

  it('leaves what isn’t an absolute Linux path alone', () => {
    for (const path of ['src/a.ts', 'C:\\x', '\\\\wsl.localhost\\Ubuntu\\x', '//server/share']) expect(toWindowsPath(path, ubuntu)).toBe(path)
  })
})

describe('environmentLabel', () => {
  it('names the distribution of a WSL folder, nothing for this computer’s', () => {
    expect(environmentLabel('\\\\wsl.localhost\\Ubuntu\\home\\me')).toBe('WSL · Ubuntu')
    expect(environmentLabel('F:\\Projekte')).toBeNull()
    expect(environmentLabel(null)).toBeNull()
  })
})
