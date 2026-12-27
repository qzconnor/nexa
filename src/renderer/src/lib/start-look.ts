/**
 * How the window looked last, for the next start: until the settings and the user's own themes are
 * there, the skeleton would show in the default theme and change its colours a moment later. Kept is
 * what was written to <html>, not the theme: a newer version has nothing to work out from an old one.
 */
const KEY = 'nexa.startLook'

export interface CaptionLook {
  symbolColor: string
  dark: boolean
}

interface StartLook extends CaptionLook {
  style: string
  theme: string
  chatWidth: string
}

function isLook(value: unknown): value is StartLook {
  const look = value as Partial<StartLook> | null
  return (
    typeof look === 'object' &&
    look !== null &&
    typeof look.dark === 'boolean' &&
    [look.style, look.symbolColor, look.theme, look.chatWidth].every((v) => typeof v === 'string' && v !== '')
  )
}

export function keepLook(caption: CaptionLook, root: HTMLElement = document.documentElement): void {
  const look: StartLook = {
    ...caption,
    style: root.style.cssText,
    theme: root.dataset.theme ?? '',
    chatWidth: root.dataset.chatWidth ?? '',
  }
  try {
    const next = JSON.stringify(look)
    if (localStorage.getItem(KEY) !== next) localStorage.setItem(KEY, next)
  } catch {
    // Storage off: the next start begins in the default theme.
  }
}

/** Puts the last look on <html>; null if there is none. */
export function restoreLook(root: HTMLElement = document.documentElement): CaptionLook | null {
  try {
    const look = JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown
    if (!isLook(look)) return null
    root.style.cssText = look.style
    root.classList.toggle('dark', look.dark)
    root.dataset.theme = look.theme
    root.dataset.chatWidth = look.chatWidth
    return { symbolColor: look.symbolColor, dark: look.dark }
  } catch {
    return null
  }
}
