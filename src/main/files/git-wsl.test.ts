import { describe, expect, it } from 'vitest'
import { wslGitConfig } from './git-wsl'

describe('wslGitConfig', () => {
  it('lets Git for Windows work on a checkout in WSL as Linux git would', () => {
    expect(wslGitConfig('\\\\wsl.localhost\\Ubuntu\\home\\me\\app')).toEqual(['-c', 'safe.directory=*', '-c', 'core.filemode=false', '-c', 'core.autocrlf=false'])
    expect(wslGitConfig('//wsl$/Debian/srv/app')).toHaveLength(6)
  })

  it('leaves other folders to git', () => {
    expect(wslGitConfig('F:\\Projekte\\app')).toEqual([])
    expect(wslGitConfig('\\\\server\\share\\app')).toEqual([])
    expect(wslGitConfig(null)).toEqual([])
  })
})
