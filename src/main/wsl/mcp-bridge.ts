import { toLinuxPath, type WslPaths } from '@shared/wsl'

/**
 * Nexa's MCP server listens on 127.0.0.1 of Windows, which a distribution in WSL 2's default network
 * (NAT) can't reach. The CLI there gets it as a stdio server instead: Nexa's own executable, started
 * through WSL's interop as a Windows process and run as Node (`ELECTRON_RUN_AS_NODE`), reads JSON-RPC
 * lines on stdin, posts each to the server and writes the answers back, also those of a stream (SSE).
 * The server is stateless and only takes POST (mcp/mcp-server.ts), so this is all there is to it.
 *
 * Kept as plain ASCII JavaScript: it goes base64 through the command line and `atob` (Latin-1) back.
 */
export const MCP_BRIDGE_SCRIPT = String.raw`
const url = process.env.NEXA_MCP_URL
const token = process.env.NEXA_MCP_TOKEN
const out = (text) => process.stdout.write(text.replace(/\r?\n/g, ' ') + '\n')
const fail = (id, message) => { if (id !== null) out(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message } })) }
async function send(line) {
  let id = null
  try { const m = JSON.parse(line); if (m && !Array.isArray(m) && m.id !== undefined) id = m.id } catch {}
  // A stream that ends without the answer would leave the CLI waiting for it until its timeout.
  let answered = false
  try {
    const res = await fetch(url, { method: 'POST', body: line, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + token } })
    if (res.status === 202 || res.status === 204) return
    if ((res.headers.get('content-type') || '').includes('text/event-stream')) {
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        let end
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const event = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          const data = event.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n')
          if (!data) continue
          try { const m = JSON.parse(data); if (m && m.id === id && ('result' in m || 'error' in m)) answered = true } catch {}
          out(data)
        }
      }
      if (!answered) fail(id, 'Nexa ended the call without an answer.')
      return
    }
    const text = (await res.text()).trim()
    if (res.ok && text) return out(text)
    fail(id, 'Nexa: HTTP ' + res.status + (text ? ' ' + text.slice(0, 200) : ''))
  } catch (error) {
    if (!answered) fail(id, 'Nexa is not reachable: ' + (error && error.message ? error.message : String(error)))
  }
}
let rest = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  rest += chunk
  let end
  while ((end = rest.indexOf('\n')) >= 0) {
    const line = rest.slice(0, end).trim()
    rest = rest.slice(end + 1)
    if (line) void send(line)
  }
})
process.stdin.on('end', () => process.exit(0))
`

/** How a CLI starts a stdio MCP server: command, arguments, variables. */
export interface StdioServer {
  command: string
  args: string[]
  env: Record<string, string>
}

/**
 * The bridge to Nexa's MCP server for a CLI in a distribution; null when Nexa's executable can't be
 * reached from there (not on a drive).
 */
export function mcpBridge(mcp: { url: string; token: string }, wsl: WslPaths, execPath = process.execPath): StdioServer | null {
  const command = toLinuxPath(execPath, wsl)
  if (!command) return null
  return {
    command,
    // `process.argv[1]` is the first argument after the script.
    args: ['-e', 'eval(atob(process.argv[1]))', Buffer.from(MCP_BRIDGE_SCRIPT, 'latin1').toString('base64')],
    // Interop hands a Windows process only the variables WSLENV names (`/w`: from Linux to Windows).
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      NEXA_MCP_URL: mcp.url,
      NEXA_MCP_TOKEN: mcp.token,
      WSLENV: 'ELECTRON_RUN_AS_NODE/w:NEXA_MCP_URL/w:NEXA_MCP_TOKEN/w',
    },
  }
}
