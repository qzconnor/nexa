import type { McpTool, McpToolResult } from './mcp-protocol'

/**
 * The tool `nexa_reload`: what the button „Neu laden“ over the chat does, for its agent. A CLI reads
 * Nexa's tools and their switches, its MCP servers and permissions only at its start, so an agent asked
 * to use something the user just turned on doesn't see it until its CLI starts anew. It only restarts
 * the agent's own chat, so it comes with Nexa's MCP server without asking first.
 */

const MAX_PROMPT = 2000

export const RELOAD_TOOL_DEF: McpTool = {
  name: 'nexa_reload',
  title: 'Neu laden',
  description:
    "Restarts this chat's CLI on the same conversation once your turn has ended, as the user's „Neu laden“ button does, and then sends you a prompt to go on with. " +
    'Tools, MCP servers, permissions and other settings a CLI reads only at its start take effect then. ' +
    'Use it when the user says a tool, MCP server or setting is there or was changed but you do not have it. End your turn right after calling it; nothing else of the conversation is lost.',
  inputSchema: {
    type: 'object',
    properties: {
      prompt: {
        type: 'string',
        description: 'The prompt you get after the restart, so you know where to go on, e.g. "Open the page with the browser tools now." Default: the user\'s prompt for going on.',
      },
    },
  },
  annotations: { title: 'Neu laden', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}

export const RELOAD_INSTRUCTIONS =
  "nexa_reload restarts this chat's CLI after your turn, so that tools and settings the user changed take effect; use it when the user says something is there that you do not have."

export function isReloadTool(name: string): boolean {
  return name === RELOAD_TOOL_DEF.name
}

/** Where the restart goes (Nexa's sessions, a fake in tests). */
export interface ReloadSource {
  reloadAfterTurn(sessionId: string, prompt: string | null): void
}

export class ReloadTool {
  constructor(private readonly source: ReloadSource) {}

  call(caller: string | null, args: Record<string, unknown>): McpToolResult {
    if (caller === null) return { content: [{ type: 'text', text: 'This connection belongs to no chat of Nexa, so there is no CLI to restart.' }], isError: true }
    const prompt = typeof args.prompt === 'string' && args.prompt.trim() ? args.prompt.trim().slice(0, MAX_PROMPT) : null
    try {
      this.source.reloadAfterTurn(caller, prompt)
    } catch (error) {
      return { content: [{ type: 'text', text: (error as Error).message }], isError: true }
    }
    return {
      content: [
        {
          type: 'text',
          text: 'Nexa restarts your CLI as soon as this turn ends and then sends you the prompt to go on. End your turn now, in one short sentence telling the user that you reload; do not start other work.',
        },
      ],
    }
  }
}
