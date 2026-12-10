import type { FormRequest, InteractionResponse } from '@shared/chat'
import type { ManageAnswer, ManageCaller, ManageConfirmed } from '@shared/manage'
import { parseRemoteChatId } from '@shared/remote-chats'
import { nameKey, splitDevice, type ChatDevice } from './chat-tools'
import type { McpTool, McpToolResult } from './mcp-protocol'

/**
 * Nexa's tools that put the app in order, for the agents (Einstellungen › Nexa-Werkzeuge › „Ordnen“):
 * projects and separators, moving, archiving and deleting chats, moving a project's folder with all
 * the CLIs keep of it, pausing the other chats meanwhile, files to the recycle bin and closing
 * programs. They change Nexa's own files while it runs, which nothing outside Nexa may. What can't be
 * taken back simply, Nexa asks the user first, in the chat of the calling agent, whatever the chat's
 * permissions; on another device too (`device`, or chats named „Gerät › Titel“): that device does it,
 * this one asks. The work itself: services/manage-ops.ts.
 */

const device = {
  type: 'string',
  description: "Another of the user's devices to act on, by its name as chat_list shows it. Default: this one.",
}
const chats = {
  type: 'array',
  items: { type: 'string' },
  description:
    'The chats: their titles as in Nexa\'s sidebar or their ids from chat_list; "self" for the chat you are in. Chats of another device as "Device › Title" or by their id, all of the same device.',
}
const project = { type: 'string', description: 'The project: its name, id or folder (project_list shows them).' }
const section = { type: 'string', description: 'The separator: its name or id (project_list shows them).' }

const def = (name: string, title: string, description: string, properties: Record<string, unknown>, required: string[] = [], destructive = false): McpTool => ({
  name,
  title,
  description,
  inputSchema: { type: 'object', properties: { ...properties, device }, ...(required.length ? { required } : {}) },
  annotations: { title, readOnlyHint: name === 'project_list', destructiveHint: destructive, openWorldHint: false },})

const ASKS = ' Nexa asks the user in this chat first, with what will happen; declined, nothing changes.'

export const MANAGE_TOOL_DEFS: McpTool[] = [
  def(
    'project_list',
    'Projekte auflisten',
    "Lists Nexa's projects under their separators in the sidebar's order: name, folder, id, how many chats, and which project new chats go into. With nesting on (as by default), indented as the sidebar shows them: a project in another's folder below it, folders between that hold projects but are none as groups.",
    {},
  ),
  def(
    'project_create',
    'Projekt anlegen',
    "Makes a project in Nexa for a folder (an existing one is returned as it is), optionally under a separator and as the default project for new chats. In the folder of another project it comes under that one's separator and shows as its subproject, unless a separator stands for a folder closer to it.",
    {
      path: { type: 'string', description: 'The folder.' },
      name: { type: 'string', description: "Default: the folder's name." },
      section,
      createFolder: { type: 'boolean', description: 'Make the folder if it is not there.' },
      default: { type: 'boolean', description: 'New chats go into this project from now on (instead of the first in the sidebar).' },
    },
    ['path'],
  ),
  def(
    'project_update',
    'Projekt ändern',
    "Renames a project, puts it under another separator or at another place in the sidebar's order (after or position; subprojects stay below their project, the order counts among the nodes beside each other), or makes it the default project for new chats (default: false undoes that). Its folder changes with project_relocate.",
    {
      project,
      name: { type: 'string' },
      section,
      after: { type: 'string', description: 'The project it comes right after (name, id or folder); it goes under the separator of that project.' },
      position: { type: 'string', enum: ['first', 'last'], description: 'First or last under its separator (or section).' },
      default: { type: 'boolean' },
    },
    ['project'],
  ),
  def('project_remove', 'Projekt entfernen', `Removes a project from Nexa together with its chats; the folder stays.${ASKS}`, { project }, ['project'], true),
  def(
    'section_create',
    'Trenner anlegen',
    "Makes a separator in Nexa's sidebar; with a folder (a workspace), the projects in it come under it: from the default separator and from separators of folders around it (a separator for FlowTech\\Produkte takes them from the one for FlowTech), not from separators without a folder the user put them under.",
    {
      name: { type: 'string' },
      path: { type: 'string', description: 'The folder it stands for, if any.' },
      createFolder: { type: 'boolean', description: 'Make the folder if it is not there.' },
      after: { type: 'string', description: 'The separator it comes after; default: last.' },
    },
  ),
  def(
    'section_update',
    'Trenner ändern',
    'Renames a separator or gives it another folder (an empty path: none).',
    { section, name: { type: 'string' }, path: { type: 'string' } },
    ['section'],
  ),
  def('section_remove', 'Trenner entfernen', 'Removes a separator; its projects come under the first one.', { section }, ['section']),
  def(
    'chat_move',
    'Chats verschieben',
    'Moves chats into another project or working folder, as dragging them in the sidebar does; Claude Code\'s conversation moves along. The folder is taken as the disk spells it (also when only its case differs: the chat takes the new spelling). With only project, a chat whose folder lies in that project already keeps its folder. A chat at work moves only within its folder; the chat you are in moves once your turn ends.',
    {
      chats,
      project: { type: 'string', description: 'The project to move them to (name, id or folder).' },
      folder: { type: 'string', description: 'The folder they work in from now on: in the project, or any folder (it gets a project unless one holds it).' },
      memory: {
        type: 'string',
        enum: ['copy', 'move'],
        description:
          "Claude Code's auto memory belongs to the folder. Default: it moves along when no other chat or session works in the old folder, else it stays there. copy: the new folder gets its files too; move: they leave the old one (other chats there lose them). Never over a memory file there: one the new folder has differently comes under a name of its own (name-aus-<old folder>.md); MEMORY.md gets the missing lines.",
      },
    },
    ['chats'],
  ),
  def(
    'chat_archive',
    'Chats archivieren',
    `Archives chats (out of the sidebar, kept under „Archiv“), or brings them back with archived: false.${ASKS.replace('first', 'first when archiving, as a checklist to untick from')}`,
    { chats, archived: { type: 'boolean', description: 'false brings archived chats back. Default: true.' } },
    ['chats'],
  ),
  def(
    'chat_delete',
    'Chats löschen',
    `Deletes chats, the CLIs' conversations into the recycle bin as the user set it; a Claude Code project folder left empty goes too, one with only the folder's auto memory stays (the answer names it).${ASKS} The user can untick chats in the list.`,
    { chats },
    ['chats'],
    true,
  ),
  def(
    'project_relocate',
    'Projekt umziehen',
    "Moves a project's folder (or any folder with projects in it) and adapts everything in one step: Nexa's projects, separators and chats, Claude Code's project folders with transcripts and memory (those of subfolders too, merged file by file into one there already), .claude.json with the paths of MCP servers, the projects' .mcp.json and .claude/settings*.json, Codex' trust entries and MCP servers, Git's safe.directory and includeIf, git worktrees in both directions, junctions and symbolic links from outside that point into the folder (in the user's profile and AppData). " +
      'A memory file the new place has with other content is not overwritten: it comes along as name-aus-<old folder>.md, entered in MEMORY.md. ' +
      'With moveFolder: false the folder is at its new place already and only the paths change; a change of case only renames (and respells the paths everywhere). dryRun: true shows the plan and changes nothing. ' +
      "The form offers to end Nexa's terminals and the processes Nexa started (MCP servers) that hold the folder; programs outside of Nexa that hold it are named (close them with programs_close). Afterwards it checks the chats in the folder (project_check). " +
      `A step failing undoes those before it, naming who holds the folder; to undo it later, relocate back. Chats at work in the folder have to be at rest first (chats_pause); the chat you are in moves once your turn ends.${ASKS}`,
    {
      project: { type: 'string', description: 'The project whose folder moves (name, id or folder); or from.' },
      from: { type: 'string', description: 'The folder that moves, instead of a project.' },
      to: { type: 'string', description: 'Where it is afterwards (the full new path, not the folder it goes into).' },
      moveFolder: { type: 'boolean', description: 'Default true. false: only the paths change, the folder is there already.' },
      dryRun: { type: 'boolean' },
    },
    ['to'],
    true,
  ),
  def(
    'project_check',
    'Chats und Repos prüfen',
    "Checks the chats after folders moved: whether each finds its folder and Claude Code's conversation where Claude Code looks for it (the project folder named after the working directory), and where a lost one lies instead; and the git repositories there, also repositories nested in others and the worktrees of each wherever they lie: branch, changes, worktrees git can't find. repair: true moves lost conversations to where they belong (not of chats at work); the summary counts them as fine then.",
    {
      project: { type: 'string', description: 'Only the chats and repositories of this project (name, id or folder).' },
      folder: { type: 'string', description: 'Only those in this folder. Default: all chats, the repositories of all projects.' },
      repair: { type: 'boolean' },
      all: { type: 'boolean', description: 'List every chat, not only those where something is off.' },
    },
  ),
  def(
    'chats_pause',
    'Andere Chats anhalten',
    "Ends the CLIs of all other chats (and their `!` commands), so that Claude Code, Codex and git keep no files open, and keeps them from starting until chats_resume, the end of your turn, or 60 minutes. Chats at work go on unless interrupt: true; those cut off go on by themselves afterwards.",
    { interrupt: { type: 'boolean', description: 'Also cut off chats in the middle of a turn.' } },
  ),
  def('chats_resume', 'Chats fortsetzen', 'Ends your pause of chats_pause; the chats cut off in their turn go on.', {}),
  def(
    'files_trash',
    'In den Papierkorb',
    `Puts files and folders into the recycle bin (restorable from there), e.g. a hundred candidates found for clean-up at once.${ASKS} The user unticks what stays.`,
    { paths: { type: 'array', items: { type: 'string' } } },
    ['paths'],
    true,
  ),
  def(
    'programs_close',
    'Programme schließen',
    `Closes programs on the computer, e.g. those that keep a folder from moving: by name (Code.exe), process id, or folder (programs running from it, naming it, with their working directory or a file open in it). Nexa's terminals and what Nexa's CLIs started (MCP servers) count too; Nexa itself and the CLIs of its chats are left out (chats_pause ends those).${ASKS} The user unticks what stays.`,
    {
      names: { type: 'array', items: { type: 'string' } },
      pids: { type: 'array', items: { type: 'number' } },
      folder: { type: 'string' },
      force: { type: 'boolean', description: 'End them at once, with what they started, instead of asking them to close.' },
    },
    [],
    true,
  ),
]

export const MANAGE_TOOL_NAMES = MANAGE_TOOL_DEFS.map((tool) => tool.name)

export const MANAGE_INSTRUCTIONS =
  "The manage tools (project_*, section_*, chat_move, chat_archive, chat_delete, project_relocate, project_check, chats_pause, chats_resume, files_trash, programs_close) change Nexa's projects and chats while it runs; Nexa's own files must not be changed any other way. " +
  'Before moving folders, pause the other chats (chats_pause) and close programs that hold the folder; project_relocate names them and offers to end those of Nexa. After folders moved by other means, project_check finds what lost its way. What deletes or moves asks the user in this chat by itself; do not ask beforehand as well.'

export function isManageTool(name: string): boolean {
  return MANAGE_TOOL_NAMES.includes(name)
}

/** The user's other devices, for calls that act there (`DeviceChats`). */
export interface ManageDevices {
  devices(): ChatDevice[]
  selfName(): string | null
  manage(device: ChatDevice, from: string, tool: string, args: Record<string, unknown>, confirmed: ManageConfirmed | null): Promise<ManageAnswer>
}

export interface ManageToolsDeps {
  /** What this device does (`ManageOps.run`). */
  run(caller: ManageCaller, tool: string, args: Record<string, unknown>, confirmed: ManageConfirmed | null): Promise<ManageAnswer>
  /** Shows the form in the chat and waits for the user (`SessionService.ask`). */
  ask(sessionId: string, request: FormRequest, signal?: AbortSignal): Promise<InteractionResponse | null>
  title(sessionId: string): string
}

const say = (text: string, isError = false): McpToolResult => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) })

export class ManageTools {
  private devices: ManageDevices | null = null

  constructor(private readonly deps: ManageToolsDeps) {}

  setDevices(devices: ManageDevices | null): void {
    this.devices = devices
  }

  async call(caller: string | null, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolResult> {
    if (caller === null) return say('This connection belongs to no chat of Nexa, so there is no user to ask.', true)
    let target: ReturnType<ManageTools['target']>
    try {
      target = this.target(args)
    } catch (error) {
      return say((error as Error).message, true)
    }
    const run = (confirmed: ManageConfirmed | null): Promise<ManageAnswer> =>
      target
        ? this.devices!.manage(target.device, caller, name, target.args, confirmed).catch((error: unknown) => ({ text: (error as Error).message, isError: true }))
        : this.deps.run({ sessionId: caller, title: this.deps.title(caller) }, name, args, confirmed)
    let answer = await run(null)
    if ('confirm' in answer) {
      const { confirm } = answer
      const request: FormRequest = {
        type: 'form',
        title: target ? `${confirm.title} (auf „${target.device.name}“)` : confirm.title,
        description: confirm.description,
        fields: confirm.fields ?? [],
        submitLabel: confirm.submitLabel,
      }
      const response = await this.deps.ask(caller, request, signal)
      if (response?.type !== 'form') return say('The form was not answered: the turn was stopped or the chat ended. Nothing changed.', true)
      if (response.action !== 'submit') return say('The user declined. Nothing changed; do not ask for the same again.')
      answer = await run(response.values ?? {})
      if ('confirm' in answer) return say('Nexa would have to ask again; nothing changed. Call the tool anew.', true)
    }
    return say(answer.text, answer.isError)
  }

  /**
   * The device a call acts on: `device`, or the one its chats name („Laptop › Titel“, the ids of
   * chat_list), with the arguments as that device reads them; null: this one.
   */
  private target(args: Record<string, unknown>): { device: ChatDevice; args: Record<string, unknown> } | null {
    const devices = this.devices?.devices() ?? []
    const self = this.devices?.selfName() ?? null
    const picked: { device: ChatDevice | null } = { device: null }
    const pick = (next: ChatDevice) => {
      if (picked.device && picked.device.id !== next.id) throw new Error('These chats are on different devices; call once per device.')
      picked.device = next
    }
    const wanted = typeof args.device === 'string' ? args.device.trim() : ''
    if (wanted && !(self && nameKey(wanted) === nameKey(self))) {
      const found = devices.find((d) => nameKey(d.name) === nameKey(wanted))
      if (!found) throw new Error(`No device of the user is called "${wanted}"${devices.length ? `; there are ${devices.map((d) => `"${d.name}"`).join(', ')}` : ''}.`)
      pick(found)
    }
    const refs = Array.isArray(args.chats) ? args.chats : typeof args.chats === 'string' ? [args.chats] : null
    const local = refs?.map((ref) => {
      if (typeof ref !== 'string') return ref
      const id = parseRemoteChatId(ref)
      const byId = id ? devices.find((d) => d.id === id.device) : undefined
      if (byId) {
        pick(byId)
        return id!.session
      }
      const split = splitDevice(ref, devices)
      if (split) {
        pick(split.device)
        return split.rest
      }
      return ref
    })
    if (!picked.device) return null
    if (!this.devices) throw new Error("Nexa can't reach the user's other devices right now.")
    const { device: _device, ...rest } = args
    return { device: picked.device, args: local ? { ...rest, chats: local } : rest }
  }
}
