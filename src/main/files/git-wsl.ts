import { isWslPath } from '@shared/wsl'

/**
 * git's config for a folder in WSL (`\\wsl.localhost\…`), where Git for Windows works on a Linux
 * checkout:
 * - `safe.directory`: its files belong to the distribution's user, not to the Windows account, and git
 *   refuses such a repository as one of „dubious ownership“. The user picked the folder for a project;
 *   `-c` counts as protected config, so git takes it.
 * - `core.filemode`: Windows reports no executable bit, so with the repository's `true` from Linux every
 *   script would show as changed.
 * - `core.autocrlf`: Git for Windows turns it on system-wide; what it checks out there (discarding a
 *   change, a worktree's reset) would get CRLF in a Linux checkout.
 * Every other folder keeps git's own settings.
 */
export function wslGitConfig(cwd: string | null | undefined): string[] {
  return cwd && isWslPath(cwd) ? ['-c', 'safe.directory=*', '-c', 'core.filemode=false', '-c', 'core.autocrlf=false'] : []
}
