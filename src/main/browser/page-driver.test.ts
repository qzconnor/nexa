import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { ActionContext } from './action-context'

vi.mock('electron', () => ({ nativeImage: {} }))

const { CDP_TIMEOUT_MS, PAGE_NOT_ANSWERING, PageDriver } = await import('./page-driver')
const { pageState, STILL_LOADING } = await import('./browser-tools/tool')

/** A page whose DevTools commands get no answer, as while a navigation to a server that never answers is under way. */
function silentPage(): InstanceType<typeof PageDriver> {
  const contents = { debugger: { sendCommand: () => new Promise<never>(() => undefined) } }
  return new PageDriver(contents as unknown as WebContents)
}

afterEach(() => {
  vi.useRealTimers()
})

describe('PageDriver.cdp', () => {
  it('gives up on a command the page never answers', async () => {
    vi.useFakeTimers()
    const answer = silentPage().cdp('Page.addScriptToEvaluateOnNewDocument', { source: '1' })
    const failed = expect(answer).rejects.toThrow(PAGE_NOT_ANSWERING)
    await vi.advanceTimersByTimeAsync(CDP_TIMEOUT_MS)
    await failed
  })

  it('gives up in frames as well', async () => {
    vi.useFakeTimers()
    const answer = silentPage().cdpIn('FRAME', 'DOM.getDocument', { depth: 0 })
    const failed = expect(answer).rejects.toThrow(PAGE_NOT_ANSWERING)
    await vi.advanceTimersByTimeAsync(CDP_TIMEOUT_MS)
    await failed
  })

  it('waits as long as it takes without a limit', async () => {
    vi.useFakeTimers()
    let answer: (value: unknown) => void = () => undefined
    const contents = { debugger: { sendCommand: () => new Promise((resolve) => (answer = resolve)) } }
    const command = new PageDriver(contents as unknown as WebContents).cdp('Runtime.evaluate', { expression: '1' }, null)
    await vi.advanceTimersByTimeAsync(CDP_TIMEOUT_MS * 3)
    answer({ result: { value: 2 } })
    await expect(command).resolves.toEqual({ result: { value: 2 } })
  })
})

describe('PageDriver keyboard', () => {
  function page(hasKeyboard: boolean) {
    const sendCommand = vi.fn(async (_method: string, _params?: Record<string, unknown>) => ({}))
    const keyboard = { take: vi.fn(async () => hasKeyboard), giveBack: vi.fn() }
    const driver = new PageDriver({ debugger: { sendCommand } } as unknown as WebContents, keyboard)
    return { driver, sendCommand, keyboard }
  }

  it('presses once the window says the page has its keyboard, and gives it back right after the keys', async () => {
    const { driver, sendCommand, keyboard } = page(true)
    await driver.press('Escape')
    expect(keyboard.take).toHaveBeenCalledOnce()
    expect(sendCommand.mock.calls.map(([method, params]) => [method, params?.key])).toEqual([
      ['Input.dispatchKeyEvent', 'Escape'],
      ['Input.dispatchKeyEvent', 'Escape'],
    ])
    expect(keyboard.giveBack).toHaveBeenCalledOnce()
    expect(keyboard.giveBack.mock.invocationCallOrder[0]).toBeGreaterThan(sendCommand.mock.invocationCallOrder.at(-1)!)
  })

  it('sends nothing while the window keeps its keyboard: Escape would stop the agent, text land in the chat', async () => {
    const { driver, sendCommand, keyboard } = page(false)
    await expect(driver.press('Escape')).rejects.toThrow("couldn't take the keyboard")
    await expect(driver.insertText('Hallo')).rejects.toThrow("couldn't take the keyboard")
    expect(sendCommand).not.toHaveBeenCalled()
    // A window that answered late has lent it meanwhile.
    expect(keyboard.giveBack).toHaveBeenCalledTimes(2)
  })

  it('gives it back after typed text that failed', async () => {
    const { driver, sendCommand, keyboard } = page(true)
    sendCommand.mockRejectedValueOnce(new Error('gone'))
    await expect(driver.insertText('Hallo')).rejects.toThrow('gone')
    expect(keyboard.giveBack).toHaveBeenCalledOnce()
  })

  it("takes it back from the page after each press of Claude's mouse, which hands the page the window's keyboard", async () => {
    const { driver, sendCommand, keyboard } = page(true)
    await driver.click(10, 20, { clickCount: 2 })
    const types = sendCommand.mock.calls.map(([, params]) => params?.type)
    expect(types).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased', 'mousePressed', 'mouseReleased'])
    expect(keyboard.giveBack).toHaveBeenCalledTimes(2)
    // Mouse input asks for no keyboard: the page acts focused without it.
    expect(keyboard.take).not.toHaveBeenCalled()
    await driver.hover(5, 5)
    expect(keyboard.giveBack).toHaveBeenCalledTimes(2)
  })
})

describe('pageState', () => {
  const context = (loading: boolean, snapshot: () => Promise<string>) =>
    ({
      dialog: () => null,
      login: () => null,
      snapshot,
      page: { contents: { isLoading: () => loading, getURL: () => 'http://localhost:3001/import' } },
    }) as unknown as ActionContext

  it('says the page is still loading when it doesn’t answer during a load', async () => {
    const ctx = context(true, () => Promise.reject(new Error(PAGE_NOT_ANSWERING)))
    expect(await pageState(ctx)).toBe(STILL_LOADING)
  })

  it('fails as before when the page has loaded', async () => {
    const ctx = context(false, () => Promise.reject(new Error(PAGE_NOT_ANSWERING)))
    await expect(pageState(ctx)).rejects.toThrow(PAGE_NOT_ANSWERING)
  })

  it('gives the snapshot when there is one', async () => {
    const ctx = context(true, () => Promise.resolve('- heading "Import"'))
    expect(await pageState(ctx)).toBe('- heading "Import"')
  })
})
