import { describe, expect, it } from 'vitest'
import { unwrapShell } from './shell-command'

describe('unwrapShell', () => {
  it('takes the command out of PowerShell', () => {
    expect(unwrapShell(`"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'Get-Content -LiteralPath hello.txt'`)).toBe(
      'Get-Content -LiteralPath hello.txt',
    )
  })

  it('undoes PowerShell quoting', () => {
    expect(unwrapShell(`powershell.exe -NoProfile -Command 'Write-Output ''hi'''`)).toBe("Write-Output 'hi'")
    expect(unwrapShell(`pwsh -Command "Add-Content x.txt -Value \`"a\`""`)).toBe('Add-Content x.txt -Value "a"')
  })

  it('finds a shell in a folder with spaces', () => {
    expect(unwrapShell(`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'git status'`)).toBe('git status')
  })

  it('takes the command out of bash and cmd', () => {
    expect(unwrapShell(`/bin/bash -lc 'ls -la src'`)).toBe('ls -la src')
    expect(unwrapShell(`bash -c "echo \\"hi\\""`)).toBe('echo "hi"')
    expect(unwrapShell(`cmd.exe /d /c "dir /b"`)).toBe('dir /b')
  })

  it('keeps the lines of a script', () => {
    expect(unwrapShell(`powershell.exe -Command 'node -e "\nconsole.log(1)\n"'`)).toBe('node -e "\nconsole.log(1)\n"')
  })

  it('leaves other commands alone', () => {
    expect(unwrapShell('git status')).toBe('git status')
    expect(unwrapShell('node -c script.js')).toBe('node -c script.js')
  })
})
