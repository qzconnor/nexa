<script setup lang="ts">
import { PencilIcon, Trash2Icon } from '@lucide/vue'
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import type { PromptTemplate } from '@shared/prompt-templates'
import { Button } from '@/components/ui/button'
import { attempt } from '@/lib/errors'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

/** The prompt templates in the settings, each to change or delete. */
const settings = useSettingsStore()
const ui = useUiStore()
const templates = computed(() => settings.settings.chat.templates)

const save = (list: readonly PromptTemplate[]) => attempt(() => settings.update({ chat: { templates: list.map((t) => ({ ...t })) } }), 'Speichern fehlgeschlagen')

async function remove(template: PromptTemplate): Promise<void> {
  const at = templates.value.indexOf(template)
  await save(templates.value.filter((t) => t !== template))
  toast(`Vorlage „${template.name}“ gelöscht`, {
    action: { label: 'Rückgängig', onClick: () => void save([...templates.value.slice(0, at), template, ...templates.value.slice(at)]) },
  })
}
</script>

<template>
  <ul v-if="templates.length" class="flex flex-col gap-1">
    <li v-for="template in templates" :key="template.name" class="flex items-center gap-2 rounded-lg border bg-background/40 py-1.5 pr-1.5 pl-3">
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="truncate text-sm font-medium">/{{ template.name }}</span>
        <span class="truncate text-xs text-muted-foreground">{{ template.description || template.text }}</span>
      </span>
      <Button variant="ghost" size="icon-sm" class="text-muted-foreground" :aria-label="`„${template.name}“ bearbeiten`" v-tooltip="'Bearbeiten'" @click="ui.templateRequest = { edit: template.name, template }">
        <PencilIcon />
      </Button>
      <Button variant="ghost" size="icon-sm" class="text-muted-foreground hover:text-destructive" :aria-label="`„${template.name}“ löschen`" v-tooltip="'Löschen'" @click="remove(template)">
        <Trash2Icon />
      </Button>
    </li>
  </ul>
  <p v-else class="text-sm text-muted-foreground">Noch keine. Ein Rechtsklick auf einen Prompt im Chat macht eine daraus, „Neue Vorlage“ beginnt mit einem leeren Text.</p>
</template>
