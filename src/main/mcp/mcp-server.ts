import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { isPlainObject } from '@shared/utils'
import type { McpCallLog } from './call-log'
import { handleRpc, INTERNAL_ERROR, INVALID_REQUEST, isRequest, PARSE_ERROR, rpcError, type McpServerSpec } from './mcp-protocol'

const HOST = '127.0.0.1'
const MAX_BODY = 4 * 1024 * 1024
/**
 * Keeps a long tool call's stream open, and tells the client it still runs: Claude Code gives up on
 * an HTTP tool after 5 min without a response or a progress notification (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`),
 * a comment alone doesn't count.
 */
const KEEPALIVE_MS = 20_000

/**
 * Who calls: a Nexa session (its id). Claude gets the token through `--mcp-config`, Codex per
 * thread in its config (`mcp_servers.nexa.http_headers`); null for a caller that belongs to no chat.
 */
export interface McpCaller {
  sessionId: string | null
  /** Keeps the arguments of its tool calls, for a CLI that may not report them (Antigravity CLI). */
  calls?: McpCallLog
}

/**
 * Nexa's MCP server (Streamable HTTP on 127.0.0.1, a free port) for the CLIs it starts. Each caller
 * gets its own bearer token, which also says whose browser its browser tools drive; requests from
 * pages (an Origin) or other host names are refused. Only POST is answered; a tool call that may take
 * long (the user has the browser) is answered as a stream that comments keep open.
 */
export class NexaMcpServer {
  private server: Server | null = null
  private port = 0
  private readonly tokens = new Map<string, McpCaller>()
  /**
   * The tool calls that run, by token and request id. A client that gives up on a call keeps its
   * stream open and says so in a `notifications/cancelled` of its own (the MCP SDK of Claude Code does),
   * so the call learns it from that, not from the connection.
   */
  private readonly inFlight = new Map<string, AbortController>()

  constructor(private readonly spec: (caller: McpCaller) => McpServerSpec) {}

  async start(): Promise<void> {
    const server = createServer((req, res) => void this.handle(req, res).catch((error) => fail(res, error)))
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, HOST, () => {
        server.off('error', reject)
        resolve()
      })
    })
    server.on('error', (error) => console.error('[mcp] server error', error))
    const address = server.address()
    this.port = typeof address === 'object' && address ? address.port : 0
    this.server = server
  }

  get running(): boolean {
    return this.server !== null
  }

  get url(): string {
    return `http://${HOST}:${this.port}/mcp`
  }

  grant(caller: McpCaller, token = randomBytes(32).toString('base64url')): string {
    this.tokens.set(token, caller)
    return token
  }

  revoke(token: string): void {
    this.tokens.delete(token)
  }

  dispose(): void {
    this.tokens.clear()
    this.server?.close()
    this.server?.closeAllConnections()
    this.server = null
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = req.headers.host ?? ''
    if ((host !== `${HOST}:${this.port}` && host !== `localhost:${this.port}`) || req.headers.origin !== undefined) {
      return sendPlain(res, 403, 'Forbidden')
    }
    if (new URL(req.url ?? '/', `http://${host}`).pathname !== '/mcp') return sendPlain(res, 404, 'Not found')
    const match = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '')
    const token = match?.[1] ?? ''
    const caller = this.tokens.get(token)
    if (!caller) return sendPlain(res, 401, 'Unauthorized')
    if (req.method === 'DELETE') return sendPlain(res, 200, '')
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST, DELETE' })
      return void res.end()
    }
    let body: string
    try {
      body = await readBody(req)
    } catch {
      return sendJson(res, 413, rpcError(null, INVALID_REQUEST, 'Request too large.'))
    }
    let message: unknown
    try {
      message = JSON.parse(body)
    } catch {
      return sendJson(res, 400, rpcError(null, PARSE_ERROR, 'Invalid JSON.'))
    }
    const spec = this.spec(caller)
    if (caller.calls && isToolCall(message)) {
      const params = (message as { params?: unknown }).params
      const name = isPlainObject(params) && typeof params.name === 'string' ? params.name : null
      if (name) caller.calls.record(name, isPlainObject(params) && isPlainObject(params.arguments) ? params.arguments : {})
    }
    const cancelled = cancelledRequest(message)
    if (cancelled !== null) this.inFlight.get(callKey(token, cancelled))?.abort()
    // The client gave up on the call: it said so, or closed the connection before the answer.
    const gone = new AbortController()
    res.on('close', () => {
      if (!res.writableFinished) gone.abort()
    })
    if (!isToolCall(message)) return this.answer(res, spec, message, gone.signal)
    const id = (message as { id: string | number }).id
    const key = callKey(token, id)
    this.inFlight.set(key, gone)
    try {
      if ((req.headers.accept ?? '').includes('text/event-stream')) await this.stream(res, spec, message, id, gone.signal)
      else await this.answer(res, spec, message, gone.signal)
    } finally {
      if (this.inFlight.get(key) === gone) this.inFlight.delete(key)
    }
  }

  /** A tool call answered as a stream that progress keeps open until the answer, which always comes. */
  private async stream(res: ServerResponse, spec: McpServerSpec, message: unknown, id: string | number, signal: AbortSignal): Promise<void> {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
    res.flushHeaders()
    const progressOf = progressToken(message)
    let progress = 0
    const keepalive = setInterval(() => {
      // A notification for a client that asked for them, which resets its wait; a comment for the rest.
      res.write(progressOf === null ? ': keepalive\n\n' : `event: message\ndata: ${JSON.stringify(progressNotification(progressOf, ++progress))}\n\n`)
    }, KEEPALIVE_MS)
    try {
      let answer: unknown
      try {
        answer = await handleRpc(spec, message, signal)
      } catch (error) {
        answer = rpcError(id, INTERNAL_ERROR, `Nexa failed on this call: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (!res.writableEnded && !res.destroyed) res.write(`event: message\ndata: ${answerData(id, answer)}\n\n`)
    } finally {
      clearInterval(keepalive)
      res.end()
    }
  }

  /** Any other message, answered as JSON (202 for notifications and responses). */
  private async answer(res: ServerResponse, spec: McpServerSpec, message: unknown, signal: AbortSignal): Promise<void> {
    const answer = await handleRpc(spec, message, signal)
    if (answer === null || (!Array.isArray(message) && !isRequest(message))) {
      res.writeHead(202)
      return void res.end()
    }
    sendJson(res, 200, answer)
  }
}

/** A running call of one caller: request ids are only unique per client. */
function callKey(token: string, id: string | number): string {
  return `${token} ${JSON.stringify(id)}`
}

/**
 * The answer of a streamed call as an event's data. A stream that ends without one leaves the client
 * waiting until its timeout (the MCP SDK takes the end of a stream for no answer), so an answer that
 * can't be written becomes an error that can.
 */
export function answerData(id: string | number, answer: unknown): string {
  try {
    const data = JSON.stringify(answer)
    if (data !== undefined) return data
  } catch {
    // below
  }
  return JSON.stringify(rpcError(id, INTERNAL_ERROR, 'Nexa could not send the result of this call.'))
}

/** The request a client gave up on (`notifications/cancelled`); null for any other message. */
export function cancelledRequest(message: unknown): string | number | null {
  if (!isPlainObject(message) || message.method !== 'notifications/cancelled' || 'id' in message) return null
  const params = message.params
  const id = isPlainObject(params) ? params.requestId : undefined
  return typeof id === 'string' || typeof id === 'number' ? id : null
}

function isToolCall(message: unknown): boolean {
  return isRequest(message) && (message as { method: string }).method === 'tools/call'
}

/** The token a client gives a request to hear of its progress (`params._meta.progressToken`); null without one. */
export function progressToken(message: unknown): string | number | null {
  const params = isPlainObject(message) ? message.params : undefined
  const meta = isPlainObject(params) ? params._meta : undefined
  const token = isPlainObject(meta) ? meta.progressToken : undefined
  return typeof token === 'string' || typeof token === 'number' ? token : null
}

/** That the call still runs: no total, it waits on the user or a page; `progress` grows with each one, as MCP asks. */
export function progressNotification(token: string | number, progress: number): unknown {
  return { jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress } }
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = chunk as Buffer
    size += buf.length
    if (size > MAX_BODY) throw new Error('too large')
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), 'Cache-Control': 'no-store' })
  res.end(payload)
}

function sendPlain(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(text)
}

function fail(res: ServerResponse, error: unknown): void {
  console.error('[mcp] request failed', error)
  if (!res.headersSent) sendPlain(res, 500, 'Internal error')
  else res.end()
}
