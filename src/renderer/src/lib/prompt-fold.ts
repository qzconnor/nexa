/** From here on the part of a prompt between its first and last words folds. */
const LONG_LINES = 16
const LONG_CHARS = 1500
/** What the user wrote around a pasted text is short; a longer paragraph belongs to the text itself. */
const NOTE_LINES = 6
const NOTE_CHARS = 600

/** A long prompt in its parts: what stands around the long one, which shows folded. */
export interface FoldedPrompt {
  before: string
  long: string
  after: string
  /** Of the long part. */
  lines: number
}

const isNote = (text: string) => text.length <= NOTE_CHARS && text.split('\n').length <= NOTE_LINES
/** A code fence opened in it and not closed. */
const openFence = (text: string) => (text.match(/^\s*(```|~~~)/gm)?.length ?? 0) % 2 === 1

/**
 * A prompt with a long text in it (a log pasted behind a question, a page of instructions), split so
 * the long part can fold while the question stays in sight, before or after it. Null for a prompt short
 * enough to show whole.
 */
export function foldPrompt(text: string): FoldedPrompt | null {
  const isLong = (part: string) => part.length > LONG_CHARS || part.split('\n').length > LONG_LINES
  if (!isLong(text)) return null
  let long = text.replace(/\r\n/g, '\n').trim()
  let before = ''
  let after = ''

  // Its first paragraph, or its first line with the paste right below it.
  const lead = /^([\s\S]*?)\n\s*\n/.exec(long)?.[1] ?? long
  const first = isNote(lead) ? lead : long.slice(0, long.indexOf('\n') + 1).trimEnd()
  if (first && isNote(first) && !openFence(first) && !/^\s*(```|~~~)/.test(first)) {
    before = first
    long = long.slice(first.length).replace(/^\s*\n/, '')
  }
  // Its last paragraph, or what follows right below a code block.
  const fence = [...long.matchAll(/^(?:```|~~~)[ \t]*$/gm)].at(-1)
  const cut = Math.max(long.lastIndexOf('\n\n'), fence ? fence.index + fence[0].length : -1)
  const last = cut > 0 ? long.slice(cut).trim() : ''
  if (last && isNote(last) && !openFence(last) && !openFence(long.slice(0, cut))) {
    after = last
    long = long.slice(0, cut).trimEnd()
  }
  // Many short paragraphs: nothing in between is long, the whole text is.
  if (!isLong(long)) return { before: '', long: text, after: '', lines: text.split('\n').length }
  return { before, long, after, lines: long.split('\n').length }
}
