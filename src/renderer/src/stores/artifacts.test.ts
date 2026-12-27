import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Artifact, ArtifactList } from '@shared/artifacts'

const known = new Set(['a', 'b'])
vi.mock('./accounts', () => ({ useAccountsStore: () => ({ get: (id: string) => (known.has(id) ? { id } : undefined) }) }))

const storage = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
})

const list = (accountId: string, titles: string[], status: ArtifactList['status'] = 'ok'): ArtifactList => ({
  accountId,
  status,
  message: null,
  artifacts: titles.map((title) => ({ id: title, title }) as Artifact),
  truncated: false,
  pinsEnabled: false,
  fetchedAt: 1,
})

let answer: (value: ArtifactList) => void
const thumbnail = vi.fn(() => Promise.resolve(null))
vi.stubGlobal('window', {
  api: { artifacts: { list: () => new Promise<ArtifactList>((resolve) => (answer = resolve)), chats: () => Promise.resolve({}), thumbnail } },
})

const { useArtifactsStore } = await import('./artifacts')
const titles = (store: ReturnType<typeof useArtifactsStore>, id: string) => store.lists[id]?.artifacts.map((a) => a.title)

beforeEach(() => {
  setActivePinia(createPinia())
  thumbnail.mockClear()
})

describe('useArtifactsStore', () => {
  it('shows the list of the last run until the new one is there', async () => {
    storage.clear()
    const first = useArtifactsStore()
    const loading = first.load('a')
    expect(first.lists.a).toBeUndefined()
    answer(list('a', ['Alt']))
    await loading

    setActivePinia(createPinia())
    const next = useArtifactsStore()
    const again = next.load('a')
    expect(titles(next, 'a')).toEqual(['Alt'])
    // The main process knows its thumbnails only with the new list.
    next.requestThumbnail('a', 'Alt', false)
    expect(thumbnail).not.toHaveBeenCalled()
    answer(list('a', ['Neu', 'Alt']))
    await again
    expect(titles(next, 'a')).toEqual(['Neu', 'Alt'])
    next.requestThumbnail('a', 'Alt', false)
    expect(thumbnail).toHaveBeenCalledOnce()
  })

  it('keeps nothing of a login that is signed out or an account that is gone', async () => {
    storage.set('nexa.artifacts', JSON.stringify({ a: list('a', ['A']), gone: list('gone', ['G']) }))
    const store = useArtifactsStore()
    const loading = store.load('a')
    answer(list('a', [], 'signed-out'))
    await loading
    expect(JSON.parse(storage.get('nexa.artifacts')!)).toEqual({})
  })
})
