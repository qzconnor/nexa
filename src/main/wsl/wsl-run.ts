import type { ChatItem, FileChange } from '@shared/chat'
import { isPlainObject } from '@shared/utils'
import { toLinuxPath, toWindowsPath, wslLocation, type WslPaths } from '@shared/wsl'
import type { RunOptions } from '../providers/provider'
import { mcpBridge } from './mcp-bridge'
import { wslDistro } from './wsl'

/**
 * A run in a WSL folder: what Nexa hands the CLI in Windows' terms, in the distribution's. More folders
 * (`dirs`) by their Linux paths (dropped where the distribution can't reach them), Nexa's MCP server
 * through the stdio bridge, and `hostPath` for the paths the CLI names. Other runs stay as they are.
 */
export async function wslRunOptions(options: RunOptions): Promise<RunOptions> {
  const at = wslLocation(options.cwd)
  if (!at) return options
  const distro = await wslDistro(at.distro)
  const bridge = options.mcp ? mcpBridge(options.mcp, distro) : null
  return {
    ...options,
    dirs: options.dirs?.map((dir) => toLinuxPath(dir, distro)).filter((dir): dir is string => !!dir),
    mcp: options.mcp && bridge ? { ...options.mcp, bridge } : undefined,
    hostPath: (path) => toWindowsPath(path, distro),
    cliPath: (path) => toLinuxPath(path, distro),
  }
}

/** A folder as the CLI names it: a WSL folder by its Linux path, every other one as it is. */
export function cliFolder(path: string): string {
  return wslLocation(path)?.path ?? path
}

/** Keys of a tool's input that hold the file it works on (Claude's Read/Edit/Write, Codex's, ACP's). */
const PATH_KEYS = ['file_path', 'notebook_path', 'path', 'filePath', 'abs_path'] as const

/**
 * A tool item of a CLI in WSL with the paths it names as Windows reaches them, so the file tree,
 * diffs and links open them: its changes, the file in its input and the detail that shows that file.
 * Commands and other text stay as the CLI wrote them.
 */
export function itemOnHost(item: ChatItem, wsl: WslPaths): ChatItem {
  if (item.kind !== 'tool') return item
  const host = (path: string) => toWindowsPath(path, wsl)
  let { detail, input } = item
  if (isPlainObject(input)) {
    const next: Record<string, unknown> = { ...input }
    for (const key of PATH_KEYS) {
      const value = next[key]
      if (typeof value !== 'string' || !value.startsWith('/')) continue
      next[key] = host(value)
      if (detail === value) detail = next[key] as string
    }
    input = next
  }
  const changes = item.changes?.map((change): FileChange => ({ ...change, path: host(change.path), ...(change.movePath ? { movePath: host(change.movePath) } : {}) }))
  return { ...item, detail, input, ...(changes ? { changes } : {}) }
}
