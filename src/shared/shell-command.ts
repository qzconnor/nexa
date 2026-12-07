/**
 * `"…\powershell.exe" -Command '…'` or `bash -lc '…'` → the command inside: Codex hands its commands
 * on wrapped in the shell that runs them.
 */
export function unwrapShell(command: string): string {
  const match = /^\s*(?:"([^"]+)"|(\S+))\s+(?:[-/]\w+\s+)*?(?:-Command|-c|-lc|\/c)\s+([\s\S]+)$/i.exec(command)
  if (!match) return command
  const exe = (match[1] ?? match[2] ?? '').split(/[\\/]/).pop() ?? ''
  const shell = /^(?:powershell|pwsh)(?:\.exe)?$/i.test(exe)
    ? 'powershell'
    : /^(?:bash|sh|zsh)(?:\.exe)?$/i.test(exe)
      ? 'posix'
      : /^cmd(?:\.exe)?$/i.test(exe)
        ? 'cmd'
        : null
  if (!shell) return command
  const inner = match[3].trim()
  const quoted = /^(['"])([\s\S]*)\1$/.exec(inner)
  if (!quoted) return inner
  const [, quote, body] = quoted
  // Undo the escapes of the shell's quoting: '' in PowerShell's single quotes, \" in POSIX double quotes.
  if (shell === 'powershell') return quote === "'" ? body.replace(/''/g, "'") : body.replace(/`"|""/g, '"')
  if (shell === 'posix' && quote === '"') return body.replace(/\\(["\\$`])/g, '$1')
  return body
}
