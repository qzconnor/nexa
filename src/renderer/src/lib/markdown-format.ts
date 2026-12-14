/**
 * Markdown for the selection in a text field, from the icons of the edit menu (EditMenu.vue): what
 * replaces which part of the text and what is selected afterwards. A second click on the same icon
 * takes the format off again, as in an editor. Applied as typed (`applyTextEdit`), so the field's
 * undo takes it back.
 */

export const MARKDOWN_FORMATS = ['bold', 'italic', 'strike', 'code', 'codeBlock', 'link', 'quote', 'list', 'orderedList'] as const
export type MarkdownFormat = (typeof MARKDOWN_FORMATS)[number]

/** A change to a field's text: `text` replaces `start`…`end`, then `selection` is selected. */
export interface TextEdit {
  start: number
  end: number
  text: string
  selection: [number, number]
}

const FENCE = '```'

export function formatMarkdown(value: string, start: number, end: number, format: MarkdownFormat): TextEdit {
  switch (format) {
    case 'bold':
      return wrap(value, start, end, '**')
    // `_` rather than `*`: next to `**` a single star is easily misread, by people and by the toggle.
    case 'italic':
      return wrap(value, start, end, '_')
    case 'strike':
      return wrap(value, start, end, '~~')
    // Code over several lines is a block: inline code ends at the line.
    case 'code':
      return value.slice(start, end).includes('\n') ? fence(value, start, end) : wrap(value, start, end, '`')
    case 'codeBlock':
      return fence(value, start, end)
    case 'link':
      return link(value, start, end)
    case 'quote':
    case 'list':
    case 'orderedList':
      return prefixLines(value, start, end, format)
  }
}

/** The selection without the spaces at its edges: Windows takes the one after a double-clicked word, and `**word **` is no bold. */
function trimmed(value: string, start: number, end: number): [number, number] {
  while (start < end && /\s/.test(value[start]!)) start++
  while (end > start && /\s/.test(value[end - 1]!)) end--
  return [start, end]
}

function wrap(value: string, from: number, to: number, marker: string): TextEdit {
  const [start, end] = trimmed(value, from, to)
  const size = marker.length
  const inner = value.slice(start, end)
  // Selected with its markers.
  if (inner.length >= 2 * size && inner.startsWith(marker) && inner.endsWith(marker)) {
    return { start, end, text: inner.slice(size, -size), selection: [start, end - 2 * size] }
  }
  // The markers right around the selection (or around the cursor, after a click on an empty pair).
  if (value.slice(start - size, start) === marker && value.slice(end, end + size) === marker) {
    return { start: start - size, end: end + size, text: inner, selection: [start - size, end - size] }
  }
  return { start, end, text: marker + inner + marker, selection: [start + size, end + size] }
}

function fence(value: string, start: number, end: number): TextEdit {
  const inner = value.slice(start, end)
  const fenced = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(inner)
  if (fenced) return { start, end, text: fenced[1]!, selection: [start, start + fenced[1]!.length] }
  // The fences stand on lines of their own; a selection of whole lines keeps its last line break after them.
  const body = inner.endsWith('\n') ? inner.slice(0, -1) : inner
  const before = start > 0 && value[start - 1] !== '\n' ? '\n' : ''
  const after = inner.endsWith('\n') || (end < value.length && value[end] !== '\n') ? '\n' : ''
  const open = start + before.length + FENCE.length + 1
  return { start, end, text: `${before}${FENCE}\n${body}\n${FENCE}${after}`, selection: [open, open + body.length] }
}

function link(value: string, from: number, to: number): TextEdit {
  const [start, end] = trimmed(value, from, to)
  const inner = value.slice(start, end)
  // An address selected is where it leads; the cursor waits for the words to show.
  if (!inner || /^(https?:\/\/|mailto:)\S+$/i.test(inner)) {
    return { start, end, text: `[](${inner || 'url'})`, selection: inner ? [start + 1, start + 1] : [start + 3, start + 6] }
  }
  const at = start + inner.length + 3
  return { start, end, text: `[${inner}](url)`, selection: [at, at + 3] }
}

/**
 * What marks a line, how a line with words gets it (the n-th of them) and an empty one, and what a
 * single empty line gets to write behind.
 */
const LINE_FORMATS = {
  // Empty lines in a quote keep their `>`: without it the quote breaks in two.
  quote: { mark: /^> ?/, add: (line: string) => `> ${line}`, empty: '>', start: '> ' },
  list: { mark: /^[-*+] /, add: (line: string) => `- ${line}`, empty: '', start: '- ' },
  orderedList: { mark: /^\d+[.)] /, add: (line: string, n: number) => `${n + 1}. ${line}`, empty: '', start: '1. ' },
} satisfies Record<string, { mark: RegExp; add: (line: string, n: number) => string; empty: string; start: string }>

function prefixLines(value: string, start: number, end: number, format: keyof typeof LINE_FORMATS): TextEdit {
  const { mark, add, empty, start: blank } = LINE_FORMATS[format]
  const from = value.lastIndexOf('\n', start - 1) + 1
  // A selection that ends at the start of a line doesn't take that line.
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end
  const found = value.indexOf('\n', last)
  const to = found < 0 ? value.length : found
  const lines = value.slice(from, to).split('\n')
  const filled = lines.filter((line) => line.trim())
  const remove = filled.length > 0 && filled.every((line) => mark.test(line))
  let n = 0
  const changed = lines.map((line) => {
    if (remove) return line.replace(mark, '')
    if (line.trim()) return add(line, n++)
    return lines.length === 1 ? blank : empty
  })
  const text = changed.join('\n')
  if (start === end) {
    // The cursor stays at its place in the text of its line.
    const shift = changed[0]!.length - lines[0]!.length
    const at = Math.max(from, start + shift)
    return { start: from, end: to, text, selection: [at, at] }
  }
  return { start: from, end: to, text, selection: [from, from + text.length] }
}

/** The fields Markdown makes sense in: those that say so (`data-markdown`). */
export function isMarkdownField(el: Element | null): el is HTMLTextAreaElement {
  return el instanceof HTMLTextAreaElement && el.dataset.markdown !== undefined && el.dataset.markdown !== 'false'
}

/**
 * The edit, done as if typed: the field's undo takes it back and its listeners (`v-model`, the
 * composer's suggestions) hear of it.
 */
export function applyTextEdit(el: HTMLTextAreaElement | HTMLInputElement, edit: TextEdit): void {
  el.focus({ preventScroll: true })
  el.setSelectionRange(edit.start, edit.end)
  if (edit.text) document.execCommand('insertText', false, edit.text)
  else if (edit.start !== edit.end) document.execCommand('delete')
  el.setSelectionRange(edit.selection[0], edit.selection[1])
}
