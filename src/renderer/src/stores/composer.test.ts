import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./device', () => ({ apiOf: () => ({}) }))

const { returnedDraft, useComposerStore } = await import('./composer')

beforeEach(() => setActivePinia(createPinia()))

describe('returnedDraft', () => {
  it('puts the prompt back before what was written since, its pictures first and once', () => {
    expect(returnedDraft({ text: 'Bau den Test', images: ['a.png'] }, { text: 'und dann', images: ['b.png', 'a.png'] })).toEqual({
      text: 'Bau den Test\nund dann',
      images: ['a.png', 'b.png'],
    })
    expect(returnedDraft({ text: 'Bau den Test', images: [] }, { text: '  ', images: [] })).toEqual({ text: 'Bau den Test', images: [] })
    expect(returnedDraft({ text: 'Bau den Test', images: [] }, undefined)).toEqual({ text: 'Bau den Test', images: [] })
  })
})

describe('useComposerStore.giveBack', () => {
  it('hands the prompt to the composer that shows the chat', () => {
    const composer = useComposerStore()
    const back = vi.fn()
    composer.attach('chat', () => {}, undefined, back)

    composer.giveBack('chat', { text: 'hallo', images: [] })

    expect(back).toHaveBeenCalledWith({ text: 'hallo', images: [] })
    expect(composer.draftOf('chat')).toBeUndefined()
  })

  it('keeps it in the draft of a chat no composer shows', () => {
    const composer = useComposerStore()
    const insert = () => {}
    composer.attach('chat', insert, undefined, vi.fn())
    composer.detach('chat', insert)
    composer.saveDraft('chat', { text: 'später', images: [] })

    composer.giveBack('chat', { text: 'hallo', images: ['x.png'] })

    expect(composer.draftOf('chat')).toEqual({ text: 'hallo\nspäter', images: ['x.png'] })
  })
})
