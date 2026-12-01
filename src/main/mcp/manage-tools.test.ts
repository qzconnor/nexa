import { describe, expect, it, vi } from 'vitest'
import type { FormRequest, InteractionResponse } from '@shared/chat'
import type { ManageAnswer } from '@shared/manage'
import { ManageTools, type ManageDevices } from './manage-tools'
import { ReloadTool } from './reload-tool'

const textOf = (result: { content: { type: string; text?: string }[] }) => result.content.map((c) => c.text ?? '').join('')
const confirm: ManageAnswer = { confirm: { title: '2 Chats löschen?', description: 'Weg damit', submitLabel: 'Löschen' } }

function tools(answers: ManageAnswer[], response: InteractionResponse | null = null) {
  const run = vi.fn(async () => answers.shift() ?? { text: 'nichts mehr' })
  const ask = vi.fn(async (_id: string, _request: FormRequest) => response)
  return { manage: new ManageTools({ run, ask, title: () => 'Ich' }), run, ask }
}

describe('ManageTools', () => {
  it('acts at once where nothing needs confirming', async () => {
    const { manage, run, ask } = tools([{ text: 'Projekte: …' }])
    expect(textOf(await manage.call('c1', 'project_list', {}))).toBe('Projekte: …')
    expect(run).toHaveBeenCalledWith({ sessionId: 'c1', title: 'Ich' }, 'project_list', {}, null)
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks the user in the chat and acts with the answer', async () => {
    const { manage, run, ask } = tools([confirm, { text: 'Gelöscht' }], { type: 'form', action: 'submit', values: { items: ['A'] } })
    expect(textOf(await manage.call('c1', 'chat_delete', { chats: ['A', 'B'] }))).toBe('Gelöscht')
    expect(ask.mock.calls[0]![1]).toMatchObject({ type: 'form', title: '2 Chats löschen?', submitLabel: 'Löschen', fields: [] })
    expect(run).toHaveBeenLastCalledWith(expect.anything(), 'chat_delete', { chats: ['A', 'B'] }, { items: ['A'] })
  })

  it('changes nothing when the user declines or the turn stops', async () => {
    const declined = tools([confirm], { type: 'form', action: 'decline' })
    expect(textOf(await declined.manage.call('c1', 'chat_delete', { chats: ['A'] }))).toContain('The user declined. Nothing changed')
    expect(declined.run).toHaveBeenCalledOnce()
    const stopped = tools([confirm], null)
    expect(await stopped.manage.call('c1', 'chat_delete', { chats: ['A'] })).toMatchObject({ isError: true })
  })

  it('needs a chat to ask in', async () => {
    const { manage, run } = tools([])
    expect(await manage.call(null, 'project_list', {})).toMatchObject({ isError: true })
    expect(run).not.toHaveBeenCalled()
  })

  it('sends calls for chats of another device there and asks here', async () => {
    const { manage, run, ask } = tools([], { type: 'form', action: 'submit', values: {} })
    const laptop = { id: 'dev1', name: 'Laptop', online: true }
    const remote = vi.fn<ManageDevices['manage']>(async (_device, _from, _tool, _args, confirmed) => (confirmed ? { text: 'Archiviert' } : confirm))
    manage.setDevices({ devices: () => [laptop], selfName: () => 'PC', manage: remote })
    const result = await manage.call('c1', 'chat_archive', { chats: ['Laptop › Alt', 'dev1:s2'] })
    expect(textOf(result)).toBe('Archiviert')
    expect(remote).toHaveBeenCalledWith(laptop, 'c1', 'chat_archive', { chats: ['Alt', 's2'] }, null)
    expect(ask.mock.calls[0]![1].title).toBe('2 Chats löschen? (auf „Laptop“)')
    expect(run).not.toHaveBeenCalled()
    // `device` naming this one stays here; chats of two devices at once are refused.
    await manage.call('c1', 'project_list', { device: 'PC' })
    expect(run).toHaveBeenCalledOnce()
    const desk = { id: 'dev2', name: 'Desktop', online: true }
    manage.setDevices({ devices: () => [laptop, desk], selfName: () => 'PC', manage: remote })
    expect(await manage.call('c1', 'chat_archive', { chats: ['Laptop › Alt', 'Desktop › Neu'] })).toMatchObject({ isError: true })
    expect(textOf(await manage.call('c1', 'project_list', { device: 'Handy' }))).toContain('No device of the user is called "Handy"')
  })
})

describe('ReloadTool', () => {
  it('restarts the caller after its turn, with its prompt', () => {
    const reloadAfterTurn = vi.fn()
    const tool = new ReloadTool({ reloadAfterTurn })
    expect(textOf(tool.call('c1', { prompt: '  Öffne jetzt die Seite.  ' }))).toContain('End your turn now')
    expect(reloadAfterTurn).toHaveBeenCalledWith('c1', 'Öffne jetzt die Seite.')
    tool.call('c1', { prompt: ' ' })
    expect(reloadAfterTurn).toHaveBeenLastCalledWith('c1', null)
    expect(tool.call(null, {})).toMatchObject({ isError: true })
  })

  it('says why it could not', () => {
    const tool = new ReloadTool({
      reloadAfterTurn: () => {
        throw new Error('Kein Chat c9')
      },
    })
    expect(tool.call('c9', {})).toEqual({ content: [{ type: 'text', text: 'Kein Chat c9' }], isError: true })
  })
})
