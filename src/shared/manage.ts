import type { FormField } from './chat'

/**
 * Nexa's tools that put the app in order (main/mcp/manage-tools.ts): projects, separators, moving,
 * archiving and deleting chats, moving a project's folder, files to the recycle bin, closing programs.
 * What can't be taken back simply, Nexa asks the user first, in the chat of the agent that calls, also
 * when the tool acts on another device (`manage.run` over Remote Control): that device answers with
 * what to ask (`confirm`), and the call goes again with the user's answer (`confirmed`).
 */

/** The form Nexa shows before it acts: what will happen, and maybe a checklist of what to include. */
export interface ManageConfirm {
  title: string
  /** Markdown. */
  description: string
  fields?: FormField[]
  submitLabel: string
}

/** What a manage tool answers: its result for the agent, or what the user has to confirm first. */
export type ManageAnswer = { text: string; isError?: boolean } | { confirm: ManageConfirm }

/** The values of the confirmed form, as the second call gets them. */
export type ManageConfirmed = Record<string, unknown>

/** Who calls: the agent's chat, by id and title; on another device, `device` names that one. */
export interface ManageCaller {
  sessionId: string
  title: string
  device?: { id: string; name: string }
}
