/*
 * The user's prompt templates (`chat.templates`): a text under a name, offered as `/name` in the
 * composer of every CLI. `{{…}}` in it are placeholders; what fills them is the window's matter
 * (renderer lib/prompt-templates.ts).
 */

export interface PromptTemplate {
  /** The command that inserts it, without the slash. */
  name: string
  description?: string
  text: string
}

export const MAX_TEMPLATES = 200
export const MAX_TEMPLATE_TEXT = 20_000
const MAX_DESCRIPTION = 200
const NAME = /^[\p{L}\d][\p{L}\d_-]{0,39}$/u

/** What was typed as a command's name: small letters, spaces as dashes; '' when nothing of it can be one. */
export function templateName(typed: string): string {
  return typed
    .trim()
    .replace(/^\/+/, '')
    .toLocaleLowerCase('de')
    .replace(/[^\p{L}\d]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

/** A template as it is kept; null for anything that is none. */
export function cleanTemplate(value: unknown): PromptTemplate | null {
  const { name, description, text } = (value ?? {}) as Partial<PromptTemplate>
  if (typeof name !== 'string' || !NAME.test(name) || typeof text !== 'string' || !text.trim() || text.length > MAX_TEMPLATE_TEXT) return null
  const about = typeof description === 'string' ? description.trim().slice(0, MAX_DESCRIPTION) : ''
  return { name, ...(about && { description: about }), text }
}

/** Whether a settings file's templates are ones Nexa could have written. */
export function areTemplates(value: unknown): value is PromptTemplate[] {
  return Array.isArray(value) && value.length <= MAX_TEMPLATES && value.every((entry) => cleanTemplate(entry) !== null) && new Set(value.map((entry: PromptTemplate) => entry.name)).size === value.length
}
