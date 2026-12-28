import type { PromptTemplate } from '@shared/prompt-templates'
import type { CommandOption } from '@shared/types'

/** `{{name}}` in a template; the name may have spaces around it. */
const PLACEHOLDER = /\{\{\s*([^{}\n]{1,40}?)\s*\}\}/g

/** Placeholders Nexa fills in itself; every other name is left for the user. */
export const FILLED_PLACEHOLDERS = [
  { name: 'eingabe', about: 'was hinter dem Befehl steht' },
  { name: 'zwischenablage', about: 'Text der Zwischenablage' },
  { name: 'branch', about: 'ausgecheckter Git-Branch' },
  { name: 'projekt', about: 'Name des Projekts' },
  { name: 'ordner', about: 'Ordner des Chats' },
  { name: 'datum', about: 'heutiges Datum' },
] as const
export type FilledPlaceholder = (typeof FILLED_PLACEHOLDERS)[number]['name']
export type TemplateValues = Partial<Record<FilledPlaceholder, string>>

const key = (name: string) => name.toLocaleLowerCase('de')

/** The names of a template's placeholders, each once, in their order. */
export function placeholdersOf(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => key(match[1]!)))]
}

/** A template ready for the field. `open`: placeholders left for the user to fill. */
export interface FilledTemplate {
  text: string
  open: string[]
}

/**
 * Fills a template. What stands behind the command (`args`) goes where `{{eingabe}}` is, else into the
 * first placeholder left open, else below the text. All in one pass: `{{…}}` in what is filled in (the
 * clipboard, say) stays as it is.
 */
export function fillTemplate(template: Pick<PromptTemplate, 'text'>, args: string, values: TemplateValues): FilledTemplate {
  const names = placeholdersOf(template.text)
  const given = new Map<string, string>(Object.entries(values).filter(([, value]) => !!value) as [string, string][])
  given.delete('eingabe')
  const typed = args.trim()
  let left = typed
  if (typed) {
    const target = names.includes('eingabe') ? 'eingabe' : names.find((name) => !given.has(name))
    if (target) {
      given.set(target, typed)
      left = ''
    }
  }
  const text = template.text.replace(PLACEHOLDER, (whole, name: string) => given.get(key(name)) ?? whole)
  return { text: left ? `${text.trimEnd()}\n\n${left}` : text, open: names.filter((name) => !given.has(name)) }
}

export interface PlaceholderSpot {
  name: string
  start: number
  end: number
}

/** The next of the `open` placeholders at or after `from`, starting over at the top; null when none is left. */
export function nextPlaceholder(text: string, open: readonly string[], from: number): PlaceholderSpot | null {
  const spots = [...text.matchAll(PLACEHOLDER)].filter((match) => open.includes(key(match[1]!))).map((match) => ({ name: match[1]!, start: match.index, end: match.index + match[0].length }))
  return spots.find((spot) => spot.start >= from) ?? spots[0] ?? null
}

/** The template a prompt calls: its first word, and what follows it. */
export function templateOf(text: string, templates: readonly PromptTemplate[]): { template: PromptTemplate; args: string } | null {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  const template = match && templates.find((t) => t.name === key(match[1]!))
  return template ? { template, args: match[2] ?? '' } : null
}

/** As the composer lists them among the commands. */
export function templateOptions(templates: readonly PromptTemplate[]): CommandOption[] {
  return templates.map((t) => {
    const open = placeholdersOf(t.text).filter((name) => name === 'eingabe' || !FILLED_PLACEHOLDERS.some((p) => p.name === name))
    return {
      name: t.name,
      description: t.description ?? t.text.replace(/\s+/g, ' ').slice(0, 120),
      argumentHint: open.length ? open.map((name) => `<${name}>`).join(' ') : undefined,
      kind: 'template',
      insert: `/${t.name}`,
    }
  })
}
