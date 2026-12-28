<script setup lang="ts">
import { RotateCcwIcon, XIcon } from '@lucide/vue'
import { computed, nextTick, ref } from 'vue'
import { chordLabel, chordOf, chordProblem } from '@shared/chord'
import { chordFor, chordOwner, CUSTOM_SHORTCUTS, DEFAULT_CHORDS, SHORTCUT_OFF, shortcutKeys, SHORTCUTS, type CustomShortcut, type ShortcutId, type ShortcutSettings } from '@shared/shortcuts'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { attempt } from '@/lib/errors'
import { shortcutAnchor } from '@/lib/settings-index'
import { cn } from '@/lib/utils'
import { useSettingsStore } from '@/stores/settings'
import SettingField from './SettingField.vue'
import SettingsSection from './SettingsSection.vue'

/** The app's shortcuts: a click on the keys takes the next ones pressed, for those that can be changed. */
const store = useSettingsStore()
const own = computed(() => store.settings.shortcuts)

const GROUPS: { anchor: 'shortcuts.chats' | 'shortcuts.window' | 'shortcuts.chat'; title: string; ids: CustomShortcut[] }[] = [
  { anchor: 'shortcuts.chats', title: 'Chats', ids: ['newChat', 'nextChat', 'previousChat', 'nextWaiting', 'chats'] },
  { anchor: 'shortcuts.window', title: 'Fenster', ids: ['commands', 'settings', 'sidebar'] },
  { anchor: 'shortcuts.chat', title: 'Im offenen Chat', ids: ['find', 'files', 'terminal', 'team'] },
]
const FIXED: ShortcutId[] = ['chatAt', 'zoom', 'renameChat', 'deleteChat']

const recording = ref<CustomShortcut | null>(null)
/** Why the keys just pressed didn't do; under the row they were pressed in. */
const problem = ref<{ id: CustomShortcut; text: string } | null>(null)
const anyOwn = computed(() => CUSTOM_SHORTCUTS.some((id) => own.value[id]))

function save(shortcuts: Partial<ShortcutSettings>): void {
  void attempt(() => store.update({ shortcuts }), 'Speichern fehlgeschlagen')
}

function record(id: CustomShortcut): void {
  problem.value = null
  recording.value = recording.value === id ? null : id
}

/** The default is kept as such: it follows if Nexa ever changes it. */
function assign(id: CustomShortcut, chord: string): void {
  const owner = chordOwner(chord, id, own.value)
  if (owner) {
    problem.value = { id, text: `${chordLabel(chord)} ist schon „${SHORTCUTS[owner].label}“.` }
    return
  }
  recording.value = null
  problem.value = null
  save({ [id]: chord === DEFAULT_CHORDS[id] ? '' : chord })
}

/** While it records, every key is the row's: neither the dialog nor the window's shortcuts get it. */
function onKeydown(event: KeyboardEvent, id: CustomShortcut): void {
  if (recording.value !== id) return
  // Tab alone goes on to the next control, as anywhere.
  if (event.key === 'Tab' && !event.ctrlKey && !event.altKey) return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat) return
  if (event.key === 'Escape') {
    recording.value = null
    problem.value = null
    return
  }
  const chord = chordOf(event)
  if (!chord) return
  const text = chordProblem(chord)
  if (text) problem.value = { id, text: `${chordLabel(chord)}: ${text}` }
  else assign(id, chord)
}

function onBlur(id: CustomShortcut): void {
  if (recording.value !== id) return
  recording.value = null
  problem.value = null
}

function reset(id: CustomShortcut): void {
  problem.value = null
  const owner = chordOwner(DEFAULT_CHORDS[id], id, own.value)
  if (owner) {
    problem.value = { id, text: `${SHORTCUTS[id].keys} ist jetzt „${SHORTCUTS[owner].label}“.` }
    return
  }
  save({ [id]: '' })
}

function resetAll(): void {
  problem.value = null
  save(Object.fromEntries(CUSTOM_SHORTCUTS.map((id) => [id, ''])) as ShortcutSettings)
}

/** The button that was clicked goes with its row's state: the keyboard stays in the row. */
function focusRow(id: CustomShortcut): void {
  void nextTick(() => document.getElementById(`shortcut-${id}`)?.focus())
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <SettingsSection
      v-for="(group, index) in GROUPS"
      :key="group.anchor"
      :anchor="group.anchor"
      :title="group.title"
      :description="index === 0 ? 'Ein Klick auf ein Kürzel, dann die neuen Tasten drücken. Esc bricht ab. Die Kürzel gelten auf diesem Gerät.' : undefined"
    >
      <template v-if="index === 0 && anyOwn" #actions>
        <Button variant="outline" size="sm" @click="resetAll"><RotateCcwIcon /> Alle zurücksetzen</Button>
      </template>
      <SettingField v-for="id in group.ids" :key="id" :anchor="shortcutAnchor(id)" :label="SHORTCUTS[id].label">
        <div class="flex flex-col items-end gap-1">
          <div class="flex items-center gap-1">
            <Button
              v-if="own[id]"
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground"
              :aria-label="`„${SHORTCUTS[id].label}“ zurücksetzen`"
              v-tooltip="`Zurück auf ${SHORTCUTS[id].keys}`"
              @click="(reset(id), focusRow(id))"
            >
              <RotateCcwIcon />
            </Button>
            <Button
              v-if="chordFor(id, own)"
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground"
              :aria-label="`„${SHORTCUTS[id].label}“ ausschalten`"
              v-tooltip="'Ausschalten'"
              @click="(save({ [id]: SHORTCUT_OFF }), focusRow(id))"
            >
              <XIcon />
            </Button>
            <Button
              :id="`shortcut-${id}`"
              variant="outline"
              :class="cn('min-w-44 bg-background/60 font-normal', recording === id && 'border-primary ring-3 ring-primary/30', own[id] && 'font-medium')"
              :aria-label="recording === id ? 'Tasten drücken' : `${SHORTCUTS[id].label}: ${shortcutKeys(id, own) || 'aus'}, ändern`"
              @click="record(id)"
              @keydown="onKeydown($event, id)"
              @blur="onBlur(id)"
            >
              <span v-if="recording === id" class="text-muted-foreground">Tasten drücken …</span>
              <template v-else>{{ shortcutKeys(id, own) || 'Aus' }}</template>
            </Button>
          </div>
          <p v-if="problem?.id === id" role="alert" class="max-w-72 text-right text-xs text-destructive">{{ problem.text }}</p>
        </div>
      </SettingField>
    </SettingsSection>

    <SettingsSection anchor="shortcuts.fixed" title="Fest" description="Diese Kürzel lassen sich nicht ändern.">
      <dl class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 text-sm">
        <template v-for="id in FIXED" :key="id">
          <dt>{{ SHORTCUTS[id].label }}</dt>
          <dd class="text-right"><Kbd>{{ SHORTCUTS[id].keys }}</Kbd></dd>
        </template>
      </dl>
    </SettingsSection>
  </div>
</template>
