import type { ChatItem, ToolItem, TurnContext } from './chat'
import type { SourceNode } from './usage-stats'

/**
 * What uses tokens, by source: each item of a chat belongs to a path of up to three levels below its
 * category („Tools › Browser › Snapshot“, „Dateien › Gelesen › src/a.ts“), and its own call or
 * message is the level below that. The CLIs count tokens per request only; what an item costs is an
 * estimate from its text (`estimateTokens`), scaled to what the CLI counted (`usage-digest.ts`).
 */

export type SourceCategory = 'messages' | 'tools' | 'files' | 'system' | 'memories' | 'skills'

export const SOURCE_CATEGORIES: readonly { id: SourceCategory; label: string }[] = [
  { id: 'messages', label: 'Nachrichten' },
  { id: 'tools', label: 'Tools' },
  { id: 'files', label: 'Dateien' },
  { id: 'system', label: 'Systemanweisungen' },
  { id: 'memories', label: 'Memories' },
  { id: 'skills', label: 'Skills' },
]

export function categoryLabel(id: string): string {
  return SOURCE_CATEGORIES.find((c) => c.id === id)?.label ?? id
}

/** Joins the levels of a path to a key: a tab, which no name of a file, tool or server holds. */
export const SOURCE_SEPARATOR = '\t'

export function sourceKey(path: readonly string[]): string {
  return path.join(SOURCE_SEPARATOR)
}

export function sourcePath(key: string): string[] {
  return key.split(SOURCE_SEPARATOR)
}

/** The source of an item and its cost in tokens, estimated from its text. */
export interface ItemSource {
  /** Category first, at most three levels below it. */
  path: string[]
  /** What the model wrote (the answer, a tool's arguments): its output tokens. */
  written: number
  /** What it read back (a tool's result, the prompt): input from then on, as long as it stays in the context. */
  read: number
  /** Stays only for the rest of its turn (thinking, which later requests leave out). */
  turnOnly?: boolean
  /** A tool call or a subagent: a request of the model ends with it. */
  call?: boolean
  /** For the list of calls: the item in one line. */
  label: string
}

/** A picture in the context, roughly (a screenshot of a page: about 1,500 tokens). */
const IMAGE_TOKENS = 1500

/**
 * Tokens of a text, roughly as the models' tokenizers count: plain ASCII about 3.6 characters a token
 * (code and prose mixed), other characters (umlauts, symbols) far fewer per token.
 */
export function estimateTokens(text: string | undefined | null): number {
  if (!text) return 0
  let ascii = 0
  let other = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++
    else other++
  }
  return Math.ceil(ascii / 3.6 + other / 1.5)
}

function jsonTokens(value: unknown): number {
  if (value === undefined || value === null) return 0
  if (typeof value === 'string') return estimateTokens(value)
  try {
    return estimateTokens(JSON.stringify(value))
  } catch {
    return 0
  }
}

/** The relative path of a file, shortened to what tells it apart: the last three levels. */
export function shortFilePath(path: string, cwd?: string): string {
  let p = path.replace(/\\/g, '/')
  const root = cwd?.replace(/\\/g, '/').replace(/\/+$/, '')
  if (root && p.toLowerCase().startsWith(`${root.toLowerCase()}/`)) p = p.slice(root.length + 1)
  const parts = p.split('/').filter(Boolean)
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : parts.join('/') || path
}

const POWERSHELL_KEYWORDS = /^(foreach|for|if|elseif|else|try|catch|finally|while|do|switch|function|param|return)$/i

/** The program a command line runs: past `cd` and variables, without path and `.exe` („git“, „npm“, „Get-ChildItem“). */
export function commandProgram(command: string | undefined): string {
  if (!command) return 'Befehl'
  for (const part of command.split(/&&|\|\||;|\n/)) {
    let line = part.trim().replace(/^\(+/, '').replace(/^&\s*/, '')
    // PowerShell's `$items = Get-ChildItem …` runs what it assigns; `$paths = '…'` only keeps a value.
    const assigned = /^\$[\w:]+\s*=\s*([\s\S]*)$/.exec(line)
    if (assigned) line = assigned[1]!.trim().replace(/^&\s*/, '')
    // A quoted program may have spaces in its path („C:\Program Files\…“).
    const quoted = /^(["'])(.+?)\1/.exec(line)
    if (assigned && quoted) continue
    const words = line.split(/\s+/).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && w !== '&' && w !== 'sudo')
    const first = quoted ? quoted[2] : words[0]?.replace(/^["'&]+|["']+$/g, '')
    if (!first || /^(cd|set-location|pushd|sl)$/i.test(first)) continue
    // A block (`foreach`, `try`, `if`) or a value: the first cmdlet in it, else the next statement.
    if (POWERSHELL_KEYWORDS.test(first) || /^[$@[\d{(]/.test(first)) {
      const cmdlet = /\b([A-Z][a-z]+-[A-Z][A-Za-z]+)\b/.exec(line)
      if (cmdlet) return cmdlet[1]!
      continue
    }
    const program = first.split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat|ps1)$/i, '')
    return program || 'Befehl'
  }
  return 'Befehl'
}

/** Nexa's own tools by family: the browser's, the drawings, the chats', the rest. */
const NEXA_FAMILIES: readonly [RegExp, string][] = [
  [/^browser_/, 'Browser'],
  [/^render_/, 'Darstellung'],
  [/^(chat_|sessions_search)/, 'Chats'],
]

/** German names of the browser's actions, the rest as the tool calls them. */
const BROWSER_ACTIONS: Record<string, string> = {
  snapshot: 'Snapshot',
  take_screenshot: 'Screenshot',
  navigate: 'Navigation',
  click: 'Klick',
  type: 'Eingabe',
  fill_form: 'Formular',
  evaluate: 'Skript',
  find: 'Suche',
  scroll: 'Scrollen',
  press_key: 'Taste',
  wait_for: 'Warten',
  tabs: 'Tabs',
  console_messages: 'Konsole',
  network_requests: 'Netzwerk',
  network_request: 'Netzwerk',
}

function mcpToolName(item: ToolItem): string {
  const claude = /^mcp__.+?__(.+)$/.exec(item.name)
  if (claude) return claude[1]!
  if (item.server && item.name.startsWith(`${item.server}.`)) return item.name.slice(item.server.length + 1)
  return item.name
}

function capitalize(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text
}

/**
 * The command a shell call ran, whole: `detail` is one line cut at 200 characters, which joins the
 * statements of a script and loses the program behind a long first one.
 */
function commandOf(item: ToolItem): string | undefined {
  const input = item.input
  if (input && typeof input === 'object') {
    const command = (input as { command?: unknown }).command
    if (typeof command === 'string') return command
    if (Array.isArray(command) && command.every((c) => typeof c === 'string')) return command.join(' ')
  }
  return item.detail
}

/** Where a tool call goes in the tree. */
export function toolPath(item: ToolItem, cwd?: string): string[] {
  if (item.byUser) return ['tools', 'Eigene Befehle (!)', commandProgram(commandOf(item))]
  switch (item.tool) {
    case 'read':
      return item.detail ? ['files', 'Gelesen', shortFilePath(item.detail, cwd)] : ['files', 'Gelesen']
    case 'edit':
    case 'write': {
      const path = item.detail ?? item.changes?.[0]?.path
      return path ? ['files', 'Geändert', shortFilePath(path, cwd)] : ['files', 'Geändert']
    }
    case 'bash': {
      const shell = /powershell/i.test(item.name) ? 'PowerShell' : item.name === 'Bash' ? 'Bash' : 'Shell'
      return ['tools', shell, commandProgram(commandOf(item))]
    }
    case 'search':
      return ['tools', 'Suche', item.title]
    case 'web':
      return ['tools', 'Web', item.title]
    case 'todo':
      return ['tools', 'Aufgabenliste']
    case 'plan':
      return ['tools', 'Plan']
    case 'question':
      return ['tools', 'Rückfragen']
    case 'image':
      return ['tools', 'Bilder']
    case 'render':
    case 'mcp': {
      const server = item.server ?? 'MCP'
      const tool = mcpToolName(item)
      if (server === 'nexa') {
        const family = NEXA_FAMILIES.find(([re]) => re.test(tool))
        if (family?.[1] === 'Browser') {
          const action = tool.replace(/^browser_/, '')
          return ['tools', 'Browser', BROWSER_ACTIONS[action] ?? capitalize(action.replace(/_/g, ' '))]
        }
        return ['tools', family?.[1] ?? 'Nexa', tool.replace(/^(render_|chat_)/, '')]
      }
      return ['tools', capitalize(server), tool]
    }
  }
  if (item.name === 'Skill') return ['skills', 'Aufgerufen', item.detail ?? 'Skill']
  return ['tools', item.title || item.name]
}

/**
 * The source of an item of the main thread (a subagent's work is its own context) and its estimated
 * size; null for what doesn't go to the model (todos, questions answered in the chat, notes).
 */
export function itemSource(item: ChatItem, cwd?: string): ItemSource | null {
  switch (item.kind) {
    case 'user': {
      const tokens = estimateTokens(item.text) + (item.images?.length ?? 0) * IMAGE_TOKENS
      const kind = item.handoff ? 'Übergabe zwischen CLIs' : item.from || item.reports ? 'Nachrichten anderer Chats' : item.afterShell ? 'Eigene Befehle (!)' : 'Nutzernachrichten'
      return { path: ['messages', kind], written: 0, read: tokens, label: oneLine(item.text) }
    }
    case 'assistant': {
      const tokens = estimateTokens(item.text)
      return { path: ['messages', 'KI-Antworten'], written: tokens, read: tokens, label: oneLine(item.text) }
    }
    case 'thinking': {
      const tokens = estimateTokens(item.text)
      return { path: ['messages', 'Gedanken'], written: tokens, read: tokens, turnOnly: true, label: oneLine(item.text) }
    }
    case 'tool': {
      const args = jsonTokens(item.input ?? item.detail) + estimateTokens(item.text)
      const image = /screenshot/i.test(item.name) || item.tool === 'image' ? IMAGE_TOKENS : 0
      const result = estimateTokens(item.output) + image
      return { path: toolPath(item, cwd), written: args, read: args + result, call: true, label: oneLine([item.title, item.detail].filter(Boolean).join(' · ')) }
    }
    case 'agent': {
      const prompt = estimateTokens(item.prompt ?? item.description)
      return { path: ['tools', 'Agents', item.agentType || 'Agent'], written: prompt, read: prompt + estimateTokens(item.result), call: true, label: oneLine(item.description) }
    }
    case 'notice':
      if (item.compaction?.after) return { path: ['messages', 'Zusammenfassungen'], written: 0, read: item.compaction.after, label: item.text }
      return null
    default:
      return null
  }
}

function oneLine(text: string | undefined): string {
  const line = (text ?? '').replace(/\s+/g, ' ').trim()
  return line.length > 140 ? `${line.slice(0, 139)}…` : line
}

/**
 * The parts of the context as Claude Code counts them (`TurnContext.parts`) by source, without the
 * conversation (`messages`), which the items stand for. Tokens by path.
 */
export function contextBaseSources(context: TurnContext | undefined): Map<string, number> | null {
  const parts = context?.parts
  if (!parts) return null
  const out = new Map<string, number>()
  const add = (path: string[], tokens: number) => {
    if (tokens > 0) out.set(sourceKey(path), (out.get(sourceKey(path)) ?? 0) + tokens)
  }
  for (const [id, tokens] of Object.entries(parts)) {
    switch (id) {
      case 'messages':
        break
      case 'system_prompt':
        add(['system', 'Systemprompt'], tokens)
        break
      case 'system_tools':
        add(['tools', 'Werkzeugdefinitionen', 'System'], tokens)
        break
      case 'mcp_tools': {
        // By server where the count names them, the rest to all of them.
        const servers = context.mcpServers ?? []
        const named = servers.reduce((sum, s) => sum + s.tokens, 0)
        for (const s of servers) add(['tools', 'Werkzeugdefinitionen', `MCP: ${s.name}`], Math.round((s.tokens / Math.max(named, tokens)) * tokens))
        if (named < tokens) add(['tools', 'Werkzeugdefinitionen', 'MCP'], tokens - named)
        break
      }
      case 'mcp_instructions':
        add(['system', 'Anweisungen der MCP-Server'], tokens)
        break
      case 'custom_agents':
        add(['system', 'Eigene Agents'], tokens)
        break
      case 'memory_files': {
        const files = context.memoryFiles ?? []
        const named = files.reduce((sum, f) => sum + f.tokens, 0)
        for (const f of files) add(['memories', shortFilePath(f.name)], Math.round((f.tokens / Math.max(named, tokens)) * tokens))
        if (named < tokens) add(['memories', 'Anweisungsdateien'], tokens - named)
        break
      }
      case 'skills':
        add(['skills', 'Verfügbare Skills'], tokens)
        break
      case 'slash_commands':
        add(['skills', 'Befehle'], tokens)
        break
      default:
        add(['system', id], tokens)
    }
  }
  return out
}

/** Where what can't be told apart goes: the CLI counts the context only as a whole (Codex, Antigravity). */
export const UNSPLIT_BASE: readonly string[] = ['system', 'Systemprompt, Werkzeuge & Memories']

/** A piece of a tree of sources: tokens at a path, and the item they belong to if it is a single one. */
export interface SourceEntry {
  path: readonly string[]
  tokens: number
  basis: 'measured' | 'estimated'
  item?: { label: string; sessionId: string; itemId: string; promptId?: string; ts: number }
}

/**
 * The tree of sources from its pieces: a node per level of the paths with the tokens of all below it,
 * an item's own node below its path's last level; the largest first on every level.
 */
export function buildSourceTree(entries: readonly SourceEntry[]): SourceNode[] {
  const roots: SourceNode[] = []
  const byId = new Map<string, SourceNode>()
  const merge = (node: SourceNode, basis: SourceNode['basis']) => {
    if (node.basis !== basis) node.basis = 'mixed'
  }
  for (const entry of entries) {
    if (!(entry.tokens > 0) || !entry.path.length) continue
    let siblings = roots
    let parent: SourceNode | null = null
    for (let i = 0; i < entry.path.length; i++) {
      const id = sourceKey(entry.path.slice(0, i + 1))
      let node = byId.get(id)
      if (!node) {
        node = { id, label: i === 0 ? categoryLabel(entry.path[0]!) : entry.path[i]!, tokens: 0, basis: entry.basis }
        byId.set(id, node)
        siblings.push(node)
      }
      node.tokens += entry.tokens
      merge(node, entry.basis)
      if (entry.item) node.count = (node.count ?? 0) + 1
      parent = node
      siblings = node.children ??= []
    }
    if (entry.item && parent) {
      const { label, ...where } = entry.item
      siblings.push({ id: `${parent.id}${SOURCE_SEPARATOR}#${entry.item.itemId}`, label: label || '(ohne Text)', tokens: entry.tokens, basis: entry.basis, item: where })
    }
  }
  const sort = (nodes: SourceNode[]) => {
    nodes.sort((a, b) => b.tokens - a.tokens)
    for (const node of nodes) {
      if (node.children?.length) sort(node.children)
      else delete node.children
    }
  }
  sort(roots)
  return roots
}
