import { afterEach, describe, expect, it } from 'vitest'
import type { McpServerSpec } from './mcp-protocol'
import { answerData, cancelledRequest, NexaMcpServer, progressNotification, progressToken } from './mcp-server'

describe('progress of a long tool call', () => {
  it('finds the token the client asked progress for', () => {
    expect(progressToken({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_user', _meta: { progressToken: 'p-7' } } })).toBe('p-7')
    expect(progressToken({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { _meta: { progressToken: 3 } } })).toBe(3)
    expect(progressToken({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_user' } })).toBeNull()
    expect(progressToken({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { _meta: { progressToken: { a: 1 } } } })).toBeNull()
    expect(progressToken(null)).toBeNull()
  })

  it('says the call still runs, as a notification that resets the client’s wait', () => {
    expect(progressNotification('p-7', 2)).toEqual({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: 'p-7', progress: 2 } })
  })
})

describe('a call the client gives up on', () => {
  it('finds the request a cancellation names', () => {
    expect(cancelledRequest({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 4, reason: 'AbortError' } })).toBe(4)
    expect(cancelledRequest({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'a' } })).toBe('a')
    expect(cancelledRequest({ jsonrpc: '2.0', method: 'notifications/cancelled', params: {} })).toBeNull()
    expect(cancelledRequest({ jsonrpc: '2.0', id: 1, method: 'notifications/cancelled', params: { requestId: 4 } })).toBeNull()
    expect(cancelledRequest({ jsonrpc: '2.0', method: 'notifications/progress', params: { requestId: 4 } })).toBeNull()
  })

  it('answers even when the answer can’t be written', () => {
    expect(JSON.parse(answerData(2, { jsonrpc: '2.0', id: 2, result: { content: [] } }))).toEqual({ jsonrpc: '2.0', id: 2, result: { content: [] } })
    expect(JSON.parse(answerData(2, { big: 1n }))).toMatchObject({ jsonrpc: '2.0', id: 2, error: { code: -32603 } })
  })
})

describe('NexaMcpServer', () => {
  let server: NexaMcpServer | null = null
  afterEach(() => server?.dispose())

  async function start(callTool: McpServerSpec['callTool']): Promise<{ url: string; token: string }> {
    server = new NexaMcpServer(() => ({ name: 'nexa', version: '1', tools: [{ name: 'wait', description: '', inputSchema: { type: 'object' } }], callTool }))
    await server.start()
    return { url: server.url, token: server.grant({ sessionId: 's1' }) }
  }

  const post = (url: string, token: string, message: unknown, token2 = token) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token2}` },
      body: JSON.stringify(message),
    })

  /** The JSON-RPC messages of a streamed answer. */
  const events = async (res: Response) =>
    (await res.text())
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as { id?: unknown; result?: unknown; error?: { code: number } })

  it('ends a call the client cancels while its stream stays open', async () => {
    let aborted = false
    const { url, token } = await start(
      (_name, _args, signal) =>
        new Promise((resolve) =>
          signal?.addEventListener('abort', () => {
            aborted = true
            resolve({ content: [{ type: 'text', text: 'stopped' }], isError: true })
          }),
        ),
    )
    const call = post(url, token, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'wait', arguments: {} } })
    const res = await call
    // Another caller's cancellation of its own request 9 doesn't touch it.
    const other = server!.grant({ sessionId: 's2' })
    expect((await post(url, token, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 9 } }, other)).status).toBe(202)
    expect(aborted).toBe(false)
    expect((await post(url, token, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 9 } })).status).toBe(202)
    expect(await events(res)).toEqual([{ jsonrpc: '2.0', id: 9, result: { content: [{ type: 'text', text: 'stopped' }], isError: true } }])
    expect(aborted).toBe(true)
  })

  it('answers a streamed call that fails inside the server with an error instead of ending without one', async () => {
    const { url, token } = await start(async () => ({ content: [{ type: 'text', text: 'x' }], extra: 1n }) as never)
    const res = await post(url, token, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'wait', arguments: {} } })
    expect(await events(res)).toEqual([expect.objectContaining({ id: 5, error: expect.objectContaining({ code: -32603 }) })])
  })
})
