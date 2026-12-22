import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountContext } from '../provider'

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '' } }))

/** What the CLI answers to `initialize`, as `probeClaude` returns it. */
const probe = vi.fn()
vi.mock('./claude-probe', async (original) => ({ ...(await original<typeof import('./claude-probe')>()), probeClaude: (...args: unknown[]) => probe(...args) }))

const { ClaudeProvider } = await import('./claude-provider')

const account = { accountId: 'a', set: {}, unset: [], accessToken: null } as unknown as AccountContext
const answer = (...names: string[]) => [{ models: names.map((name) => ({ value: name.toLowerCase(), displayName: name })) }]

function provider(cli: { stamp: string }) {
  const claude = new ClaudeProvider(() => ({ path: '' }) as never)
  vi.spyOn(claude.binary, 'stamp').mockImplementation(() => cli.stamp)
  return claude
}

afterEach(() => {
  probe.mockReset()
  vi.useRealTimers()
})

describe('ClaudeProvider.models', () => {
  it('keeps the models a while', async () => {
    const claude = provider({ stamp: 'claude.exe|1|1' })
    probe.mockResolvedValue(answer('Opus 5.5'))
    await claude.models(account)
    expect((await claude.models(account)).map((m) => m.label)).toEqual(['Opus 5.5'])
    expect(probe).toHaveBeenCalledOnce()
  })

  it('asks again once the CLI updated itself: the new version brings new models', async () => {
    const cli = { stamp: 'claude.exe|1|1' }
    const claude = provider(cli)
    probe.mockResolvedValueOnce(answer('Opus 5.5')).mockResolvedValueOnce(answer('Opus 5.6', 'Opus 5.5'))
    await claude.models(account)
    cli.stamp = 'claude.exe|2|2'
    expect((await claude.models(account)).map((m) => m.label)).toEqual(['Opus 5.6', 'Opus 5.5'])
    expect(probe).toHaveBeenCalledTimes(2)
  })

  it('asks again after a while, and when told to (the menu’s „Neu laden“)', async () => {
    vi.useFakeTimers()
    const claude = provider({ stamp: 'claude.exe|1|1' })
    probe.mockResolvedValue(answer('Opus 5.5'))
    await claude.models(account)
    await claude.models(account, true)
    expect(probe).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(31 * 60_000)
    await claude.models(account)
    expect(probe).toHaveBeenCalledTimes(3)
  })

  it('keeps the last list when the CLI doesn’t answer', async () => {
    const cli = { stamp: 'claude.exe|1|1' }
    const claude = provider(cli)
    probe.mockResolvedValueOnce(answer('Opus 5.5')).mockResolvedValueOnce(null)
    await claude.models(account)
    expect((await claude.models(account, true)).map((m) => m.label)).toEqual(['Opus 5.5'])
  })
})
