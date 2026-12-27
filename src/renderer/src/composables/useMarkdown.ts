import MarkdownIt from 'markdown-it'
import { chatRefAt } from '@shared/chat-refs'
import { fenceLanguage, hasLanguage, highlightCode, loadLanguage } from '@/lib/syntax'

function createRenderer(breaks: boolean, highlight: boolean) {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks,
    typographer: false,
    // Code blocks in a loaded language come highlighted (escaped by highlight.js), the others plain.
    highlight: highlight
      ? (code, info) => {
          const language = fenceLanguage(info)
          const html = language ? highlightCode(code, language) : null
          return html ? `<pre><code class="hljs language-${language}">${html}</code></pre>` : ''
        }
      : null,
  })
  // markdown-it drops `file:` links to plain text. The CLIs link files they wrote that way (Antigravity
  // its walkthroughs, Codex the files it touched); a click never navigates (`handleMarkdownClick`).
  const defaultValidateLink = md.validateLink.bind(md)
  md.validateLink = (url) => /^file:/i.test(url.trim()) || defaultValidateLink(url)
  const defaultLinkOpen =
    md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    // An agent's link to another chat (`[Titel](nexa-chat:ID)`): the same mark as `#Name`, while the
    // chat is there; else only its text, as nothing would open.
    const chat = CHAT_LINK.exec(String(tokens[idx].attrGet('href') ?? ''))?.[1]
    if (chat !== undefined) {
      const known = !!(env as MarkdownEnv | undefined)?.chats?.has(chat)
      const close = closingLink(tokens, idx)
      if (close) close.meta = { chatLink: known }
      if (!known) return ''
      const label = tokens[idx + 1]
      const hash = label?.type === 'text' && label.content.startsWith('#') ? '' : ' data-hash'
      return `<span class="chat-ref" data-chat="${md.utils.escapeHtml(chat)}" role="link" tabindex="0"${hash}>`
    }
    tokens[idx].attrSet('target', '_blank')
    tokens[idx].attrSet('rel', 'noopener noreferrer')
    return defaultLinkOpen(tokens, idx, options, env, self)
  }
  md.renderer.rules.link_close = (tokens, idx, options, _env, self) => {
    const meta = tokens[idx].meta as { chatLink?: boolean } | null
    if (meta && 'chatLink' in meta) return meta.chatLink ? '</span>' : ''
    return self.renderToken(tokens, idx, options)
  }
  // Every code block gets a copy button (Markdown.vue handles the click).
  const defaultFence = md.renderer.rules.fence!
  md.renderer.rules.fence = (tokens, idx, options, env, self) =>
    defaultFence(tokens, idx, options, env, self).replace(/^<pre>/, '<pre><button type="button" data-copy class="code-copy" aria-label="Code kopieren"></button>')
  // Tables in a frame of their own that scrolls (the header stays), sorted by a click on a header
  // cell (Markdown.vue). Only header cells are `th` in markdown.
  md.renderer.rules.table_open = () => '<div class="md-table"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'
  md.renderer.rules.th_open = (tokens, idx, options, _env, self) => {
    tokens[idx].attrSet('tabindex', '0')
    tokens[idx].attrSet('aria-sort', 'none')
    return self.renderToken(tokens, idx, options)
  }
  // `#Name` of another chat (shared/chat-refs.ts), only where the text comes with chats to name and the
  // name is one of them: a mark that opens the chat (Markdown.vue). Others stay text.
  md.inline.ruler.before('emphasis', 'chat_ref', (state, silent) => {
    const chats = (state.env as MarkdownEnv | undefined)?.chats
    if (!chats) return false
    const found = chatRefAt(state.src, state.pos, chats.resolve)
    if (!found) return false
    if (!silent) {
      const token = state.push('chat_ref', '', 0)
      token.content = state.src.slice(state.pos, found.end)
      token.meta = { chat: found.target }
    }
    state.pos = found.end
    return true
  })
  md.renderer.rules.chat_ref = (tokens, idx) => {
    const token = tokens[idx]
    const chat = md.utils.escapeHtml(String((token.meta as { chat: string }).chat))
    return `<span class="chat-ref" data-chat="${chat}" role="link" tabindex="0">${md.utils.escapeHtml(token.content)}</span>`
  }
  return md
}

/** `nexa-chat:ID`, also written as a URL (`nexa-chat://ID`). */
const CHAT_LINK = /^nexa-chat:(?:\/\/)?([^\s/?#]+)\/?$/i

/** The `link_close` of the link that opens at `idx`. */
function closingLink(tokens: { type: string }[], idx: number): { meta: unknown } | null {
  for (let i = idx + 1; i < tokens.length; i++) if (tokens[i]!.type === 'link_close') return tokens[i] as { type: string; meta: unknown }
  return null
}

/** The chats a message may name (`useChatRefs`): `#Name` by its title, an agent's `nexa-chat:ID` link by its id. */
export interface MarkdownChats {
  /** The id of the chat a `#` reference names, or null. */
  resolve(name: string): string | null
  /** Whether there is a chat with this id. */
  has(id: string): boolean
}

/** What a text brings to its rendering. */
export interface MarkdownEnv {
  /** Only messages of the chat have them. */
  chats?: MarkdownChats
}

const instances = new Map<string, ReturnType<typeof createRenderer>>()

/**
 * Shared markdown renderer. Raw HTML is disabled, so the output is safe for v-html. `breaks`: every
 * line break counts, as in what a user typed; Claude's answers are markdown where it doesn't.
 * `highlight` off: code blocks stay plain, for text that is still streaming.
 */
export function useMarkdown(breaks = false, highlight = true) {
  const key = `${breaks}:${highlight}`
  let md = instances.get(key)
  if (!md) instances.set(key, (md = createRenderer(breaks, highlight)))
  // A fresh env each time: markdown-it keeps link references in it.
  return { render: (source: string, env?: MarkdownEnv) => md.render(source, { ...env }) }
}

type Renderer = ReturnType<typeof createRenderer>
type Tokens = ReturnType<Renderer['parse']>
/** What markdown-it takes and keeps while parsing: ours (`MarkdownEnv`) and the link targets it found. */
type ParserEnv = Parameters<Renderer['parse']>[1]

/** The tokens of each block of the document's top level (a paragraph, a whole list, a table). */
function topBlocks(tokens: Tokens): Tokens[] {
  const blocks: Tokens[] = []
  let depth = 0
  for (const token of tokens) {
    if (depth === 0 && token.nesting >= 0) blocks.push([])
    blocks.at(-1)!.push(token)
    depth += token.nesting
  }
  return blocks
}

/**
 * A text's HTML block by block (joined, what `render` gives), for one that keeps growing: `update`
 * parses only its end again. A long answer was parsed whole, and its whole DOM replaced, for every few
 * words that came; with the blocks the page changes only those that did.
 *
 * What is through stays as it is, highlighted. The last two blocks aren't through: the last one is
 * still being written, and may turn out to belong to the one before it (`2` becomes `2.`, the next point
 * of the list above). Only a link's target defined further down than its use is missed; the text once
 * complete is rendered anew anyway (`blocks`).
 */
export function useMarkdownStream(breaks = false) {
  useMarkdown(breaks, false)
  useMarkdown(breaks, true)
  const plain = instances.get(`${breaks}:false`)!
  const colored = instances.get(`${breaks}:true`)!
  let done: string[] = []
  /** The text `done` is of. */
  let through = ''
  let named: MarkdownChats | undefined
  /** The link targets defined in `through` (markdown-it's), for what comes after it. */
  let references: NonNullable<ParserEnv['references']> = {}

  function update(source: string, chats?: MarkdownChats): string[] {
    if (!source.startsWith(through) || named !== chats) {
      done = []
      through = ''
      named = chats
      references = {}
    }
    const rest = source.slice(through.length)
    // A copy: the first definition of a target counts, and one at the end is still being written.
    const env = { chats, references: { ...references } }
    const blocks = topBlocks(plain.parse(rest, env))
    const ready = blocks.slice(0, -2)
    const open = blocks.slice(-2)
    if (ready.length) {
      done = [...done, ...ready.map((tokens) => colored.renderer.render(tokens, colored.options, env))]
      const ended = rest.slice(0, lineStart(rest, open[0]![0]!.map![0]))
      through += ended
      if (Object.keys(env.references).length > Object.keys(references).length) plain.parse(ended, { references })
    }
    return [...done, ...open.map((tokens) => plain.renderer.render(tokens, plain.options, env))]
  }

  /** The complete text in the same blocks, with its code highlighted. */
  function blocks(source: string, chats?: MarkdownChats): string[] {
    const whole: ParserEnv = { chats }
    return topBlocks(colored.parse(source, whole)).map((tokens) => colored.renderer.render(tokens, colored.options, whole))
  }

  return { update, blocks }
}

/** Where a line of a text begins, counting line ends as markdown-it does. */
function lineStart(text: string, line: number): number {
  const ends = /\r\n?|\n/g
  for (let i = 0; i < line; i++) if (!ends.exec(text)) return text.length
  return ends.lastIndex
}

/** The languages of the code blocks in a markdown text, as highlight.js names them. */
export function fenceLanguages(source: string): string[] {
  const found = new Set<string>()
  for (const match of source.matchAll(/^ {0,3}(?:`{3,}|~{3,})[ \t]*([^\s`]+)/gm)) {
    const language = fenceLanguage(match[1]!)
    if (language) found.add(language)
  }
  return [...found]
}

/**
 * Loads the languages of a text's code blocks that aren't loaded yet; true when one was, so the text is
 * rendered again with them highlighted.
 */
export async function loadFenceLanguages(source: string): Promise<boolean> {
  const missing = fenceLanguages(source).filter((language) => !hasLanguage(language))
  if (missing.length === 0) return false
  const loaded = await Promise.all(missing.map(loadLanguage))
  return loaded.some(Boolean)
}

/**
 * The file a link in an answer points to: an absolute path or a `file://` URL (Windows `file:///C:/…`,
 * elsewhere `file:///home/…`), without a line anchor (`#L12`); null for anything else. Not a share
 * (`//server/…`): opening it would make Windows sign in to that server with the user's account.
 */
export function linkedFile(href: string): string | null {
  const match = /^(?:file:\/\/)?(\/?[a-z]:[\\/].*|\/(?!\/).*)$/i.exec(href.trim())
  if (!match) return null
  let path = match[1]!.replace(/#L\d+.*$/, '')
  // `file:///C:/x` leaves `/C:/x`: the drive comes first on Windows.
  if (/^\/[a-z]:[\\/]/i.test(path)) path = path.slice(1)
  try {
    return decodeURI(path)
  } catch {
    return path
  }
}

/**
 * Opens markdown links in the system browser instead of navigating the app window; a linked file
 * through `openFile`, which asks before running a program or script.
 */
export function handleMarkdownClick(event: MouseEvent, openFile: (path: string) => Promise<void>): void {
  const anchor = (event.target as HTMLElement | null)?.closest('a')
  if (!anchor) return
  event.preventDefault()
  const href = anchor.getAttribute('href') ?? ''
  if (/^https?:\/\//i.test(href)) {
    void window.api.app.openExternal(href)
    return
  }
  const file = linkedFile(href)
  if (file) void openFile(file)
}
