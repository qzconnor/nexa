import { inject, provide, type InjectionKey } from 'vue'
import type { Bookmark } from '@shared/bookmarks'

/** The bookmarks of the open chat, for its messages to show and set theirs (the chat view holds them). */
export interface BookmarksControl {
  /** Off where the chat may only be read (another device's). */
  readonly enabled: boolean
  has(itemId: string): boolean
  toggle(bookmark: Bookmark): void
}

const KEY: InjectionKey<BookmarksControl> = Symbol('bookmarks')

export const provideBookmarks = (control: BookmarksControl): void => provide(KEY, control)

export const useBookmarks = (): BookmarksControl | null => inject(KEY, null)
