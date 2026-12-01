import { spawn } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { afterEach, describe, expect, it } from 'vitest'
import { mcpBridge } from './mcp-bridge'

/** A stand-in for Nexa's MCP server: JSON, a stream for tool calls, 202 for notifications, 401 without the token. */
function fakeServer(): Promise<{ server: Server; url: string; seen: { auth?: string; body: string }[] }> {
  const seen: { auth?: string; body: string }[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')))
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, body })
      if (req.headers.authorization !== 'Bearer tok') return res.writeHead(401).end('Unauthorized')
      const message = JSON.parse(body) as { id?: number; method: string; params?: { name?: string } }
      if (message.id === undefined) return res.writeHead(202).end()
      if (message.method === 'tools/call') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write(': keepalive\n\n')
        if (message.params?.name === 'silent') return res.end()
        res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'ä\nb' }] } })}\n\n`)
        return
      }
      const payload = JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { ok: true } }, null, 2)
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(payload)
    })
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, seen })),
  )
}

let server: Server | null = null
afterEach(() => server?.close())

/** Runs the bridge as the CLI in WSL would, here with this Node instead of Nexa's executable. */
function runBridge(url: string, token: string, lines: string[], expected: number): Promise<unknown[]> {
  const bridge = mcpBridge({ url, token }, { distro: 'Ubuntu', mountRoot: '/mnt/' }, 'C:\\Program Files\\Nexa\\Nexa.exe')!
  expect(bridge.command).toBe('/mnt/c/Program Files/Nexa/Nexa.exe')
  const child = spawn(process.execPath, bridge.args, { env: { ...process.env, ...bridge.env }, stdio: ['pipe', 'pipe', 'inherit'] })
  const answers: unknown[] = []
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`only ${answers.length} answers`)), 10_000)
    createInterface({ input: child.stdout }).on('line', (line) => {
      answers.push(JSON.parse(line))
      if (answers.length === expected) {
        clearTimeout(timer)
        child.stdin.end()
        resolve(answers)
      }
    })
    for (const line of lines) child.stdin.write(`${line}\n`)
  })
}

describe('mcpBridge', () => {
  it('posts each line to the server and writes its answers back, one per line, also from a stream', async () => {
    const fake = await fakeServer()
    server = fake.server
    const answers = await runBridge(
      fake.url,
      'tok',
      [
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
        JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'x' } }),
      ],
      2,
    )
    expect(answers).toEqual(
      expect.arrayContaining([
        { jsonrpc: '2.0', id: 1, result: { ok: true } },
        { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'ä\nb' }] } },
      ]),
    )
    expect(fake.seen.every((r) => r.auth === 'Bearer tok')).toBe(true)
  })

  it('answers a request the server refused with an error, so the CLI doesn’t wait for it', async () => {
    const fake = await fakeServer()
    server = fake.server
    const [answer] = await runBridge(fake.url, 'wrong', [JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' })], 1)
    expect(answer).toMatchObject({ jsonrpc: '2.0', id: 7, error: { code: -32603 } })
    expect((answer as { error: { message: string } }).error.message).toContain('401')
  })

  it('answers a call whose stream ended without an answer with an error, so the CLI doesn’t wait for it', async () => {
    const fake = await fakeServer()
    server = fake.server
    const [answer] = await runBridge(fake.url, 'tok', [JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'silent' } })], 1)
    expect(answer).toMatchObject({ jsonrpc: '2.0', id: 3, error: { code: -32603, message: 'Nexa ended the call without an answer.' } })
  })

  it('needs Nexa on a drive the distribution mounts', () => {
    expect(mcpBridge({ url: 'u', token: 't' }, { distro: 'Ubuntu', mountRoot: '/mnt/' }, '\\\\server\\share\\Nexa.exe')).toBeNull()
  })
})
