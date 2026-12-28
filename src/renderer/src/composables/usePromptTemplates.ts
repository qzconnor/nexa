import { computed, type Ref } from 'vue'
import type { PromptTemplate } from '@shared/prompt-templates'
import { fillTemplate, placeholdersOf, type FilledTemplate, type TemplateValues } from '@/lib/prompt-templates'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'
import { useGitBranch } from './useGitBranch'

const slashes = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '')

/** The user's prompt templates and what fills them in the composer; `root`: the folder it works in. */
export function usePromptTemplates(root: Readonly<Ref<string | null>>) {
  // This device's, also in another one's chat: they are the user's, not the chat's.
  const settings = useSettingsStore(null)
  const projects = useProjectsStore()
  const templates = computed<readonly PromptTemplate[]>(() => settings.settings.chat.templates)

  // Only watched when a template asks for it.
  const repo = useGitBranch(() => (templates.value.some((t) => placeholdersOf(t.text).includes('branch')) ? root.value : null))

  function projectName(): string {
    const folder = root.value && slashes(root.value)
    if (!folder) return ''
    const around = projects.projects.filter((p) => `${folder}/`.toLowerCase().startsWith(`${slashes(p.path)}/`.toLowerCase()))
    return around.sort((a, b) => b.path.length - a.path.length)[0]?.name ?? folder.split('/').pop()!
  }

  async function fill(template: PromptTemplate, args: string): Promise<FilledTemplate> {
    const names = placeholdersOf(template.text)
    const values: TemplateValues = {
      projekt: projectName(),
      ordner: root.value ?? '',
      branch: repo.value?.branch?.name ?? '',
      datum: new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    }
    // Asked for only when it is needed; what can't be read (a picture) leaves the placeholder open.
    if (names.includes('zwischenablage')) values.zwischenablage = (await navigator.clipboard.readText().catch(() => '')).trim()
    return fillTemplate(template, args, values)
  }

  return { templates, fill }
}
