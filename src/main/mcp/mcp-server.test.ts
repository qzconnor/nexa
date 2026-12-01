import { describe, expect, it } from 'vitest'
import { progressNotification, progressToken } from './mcp-server'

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
