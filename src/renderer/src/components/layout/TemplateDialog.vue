<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { MAX_TEMPLATE_TEXT, MAX_TEMPLATES, templateName, type PromptTemplate } from '@shared/prompt-templates'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { isAppCommandName } from '@/lib/chat-commands'
import { toastError } from '@/lib/errors'
import { FILLED_PLACEHOLDERS } from '@/lib/prompt-templates'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

/** A prompt template, new or changed: its name (the command), what it is for and its text. */
const ui = useUiStore()
const settings = useSettingsStore()

const open = computed({
  get: () => ui.templateRequest !== null,
  set: (value) => {
    if (!value) ui.templateRequest = null
  },
})
/** The name of the one being changed; null for a new one. Kept while the dialog closes. */
const edited = ref<string | null>(null)
const name = ref('')
const description = ref('')
const text = ref('')
const saving = ref(false)
const field = useTemplateRef<HTMLTextAreaElement>('field')

watch(
  () => ui.templateRequest,
  (request) => {
    if (!request) return
    edited.value = request.edit
    name.value = request.template.name ?? ''
    description.value = request.template.description ?? ''
    text.value = request.template.text ?? ''
    saving.value = false
  },
  { immediate: true },
)

const command = computed(() => templateName(name.value))
const others = computed(() => settings.settings.chat.templates.filter((t) => t.name !== edited.value))
const problem = computed(() => {
  if (!name.value.trim()) return null
  if (!command.value) return 'Der Name braucht Buchstaben oder Ziffern.'
  if (isAppCommandName(command.value)) return `/${command.value} ist ein Befehl von Nexa.`
  return others.value.some((t) => t.name === command.value) ? `/${command.value} gibt es schon.` : null
})
const full = computed(() => edited.value === null && others.value.length >= MAX_TEMPLATES)
const ready = computed(() => !!command.value && !problem.value && !!text.value.trim() && !full.value && !saving.value)

/** A placeholder at the cursor, where a click on its name puts it. */
function insert(placeholder: string): void {
  const el = field.value
  const start = el?.selectionStart ?? text.value.length
  const end = el?.selectionEnd ?? start
  const snippet = `{{${placeholder}}}`
  text.value = text.value.slice(0, start) + snippet + text.value.slice(end)
  void nextTick(() => {
    el?.focus()
    el?.setSelectionRange(start + snippet.length, start + snippet.length)
  })
}

async function save(): Promise<void> {
  if (!ready.value) return
  saving.value = true
  const about = description.value.trim()
  const template: PromptTemplate = { name: command.value, ...(about && { description: about }), text: text.value.trim() }
  // At its place in the list, a new one at the end.
  const list = settings.settings.chat.templates.map((t) => ({ ...t }))
  const at = list.findIndex((t) => t.name === edited.value)
  if (at >= 0) list[at] = template
  else list.push(template)
  try {
    await settings.update({ chat: { templates: list } })
    open.value = false
  } catch (error) {
    toastError(error, 'Vorlage nicht gespeichert')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{{ edited === null ? 'Neue Vorlage' : 'Vorlage bearbeiten' }}</DialogTitle>
        <DialogDescription>Im Eingabefeld ist sie ein Befehl: „/“ und ihr Name setzt den Text ein, in jedem Chat und mit jeder CLI.</DialogDescription>
      </DialogHeader>

      <form id="template-form" class="flex flex-col gap-4" @submit.prevent="save" @keydown.ctrl.enter.prevent="save">
        <div class="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel for="template-name">Name</FieldLabel>
            <Input id="template-name" v-model="name" maxlength="60" spellcheck="false" autocomplete="off" placeholder="z. B. review" :aria-invalid="!!problem || undefined" aria-describedby="template-name-hint" />
            <FieldDescription id="template-name-hint" :class="problem ? 'text-destructive' : undefined">
              {{ problem ?? (command ? `Aufruf mit /${command}` : 'Der Befehl, der sie einsetzt') }}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel for="template-description">Beschreibung</FieldLabel>
            <Input id="template-description" v-model="description" maxlength="200" autocomplete="off" placeholder="Steht in der Befehlsliste" />
            <FieldDescription>Kann leer bleiben</FieldDescription>
          </Field>
        </div>

        <Field>
          <FieldLabel for="template-text">Text</FieldLabel>
          <textarea
            id="template-text"
            ref="field"
            v-model="text"
            data-markdown
            :maxlength="MAX_TEMPLATE_TEXT"
            placeholder="Prüfe {{datei}} auf Fehler und schlage Tests vor."
            class="field-sizing-content max-h-[40vh] min-h-32 w-full resize-none rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
          />
          <FieldDescription>
            Eigene Platzhalter wie <code v-pre>{{datei}}</code> füllst du nach dem Einsetzen aus, Tab springt von einem zum nächsten. Diese füllt Nexa:
          </FieldDescription>
          <div class="flex flex-wrap gap-1.5">
            <Button
              v-for="p in FILLED_PLACEHOLDERS"
              :key="p.name"
              type="button"
              variant="outline"
              size="xs"
              class="rounded-full font-normal"
              v-tooltip="p.about"
              @click="insert(p.name)"
            >
              {{ p.name }}
            </Button>
          </div>
        </Field>
        <p v-if="full" class="text-xs text-destructive">Mehr als {{ MAX_TEMPLATES }} Vorlagen gehen nicht.</p>
      </form>

      <DialogFooter>
        <Button variant="outline" :disabled="saving" @click="open = false">Abbrechen</Button>
        <Button type="submit" form="template-form" :disabled="!ready">
          <Spinner v-if="saving" data-icon="inline-start" />
          Speichern
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
