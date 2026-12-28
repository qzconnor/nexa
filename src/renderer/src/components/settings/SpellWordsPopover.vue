<script setup lang="ts">
import { ChevronDownIcon, PlusIcon, XIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { spellWord, type SpellWordList, type SpellWords } from '@shared/spellcheck'
import SegmentedControl from '@/components/common/SegmentedControl.vue'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { attempt } from '@/lib/errors'

/**
 * The user's own words (Einstellungen › Chat › Eingabe): those taken into the dictionary and those
 * ignored, from the menu of a right click (EditMenu.vue) or typed here; each can go again.
 */
defineProps<{ disabled?: boolean }>()

const LISTS = [
  { value: 'dictionary', label: 'Wörterbuch' },
  { value: 'ignored', label: 'Ignoriert' },
] as const satisfies readonly { value: SpellWordList; label: string }[]

const words = shallowRef<SpellWords>({ dictionary: [], ignored: [] })
const list = ref<SpellWordList>('dictionary')
const typed = ref('')

const shown = computed(() => words.value[list.value])
const total = computed(() => words.value.dictionary.length + words.value.ignored.length)
const label = computed(() => (total.value === 1 ? '1 Wort' : `${total.value || 'Keine'} Wörter`))
const valid = computed(() => spellWord(typed.value))

const load = () => attempt(async () => void (words.value = await window.api.spellcheck.words()))
void load()
// Also when a word comes in from the menu of a right click while this is open.
onBeforeUnmount(window.api.spellcheck.onChanged(() => void load()))

async function add(): Promise<void> {
  const word = valid.value
  if (!word) return
  typed.value = ''
  await attempt(() => window.api.spellcheck.addWord(word, list.value), 'Wort konnte nicht gespeichert werden')
}

/** Straight into the field: typing a word is what one comes for. */
function onOpen(event: Event): void {
  event.preventDefault()
  document.getElementById('spell-word')?.focus()
}

const remove = (word: string) => void attempt(() => window.api.spellcheck.removeWord(word, list.value), 'Wort konnte nicht entfernt werden')
</script>

<template>
  <Popover>
    <PopoverTrigger as-child>
      <Button variant="outline" class="min-w-44 justify-between bg-background/60 font-normal" :disabled="disabled" aria-label="Eigenes Wörterbuch">
        <span class="truncate">{{ label }}</span>
        <ChevronDownIcon class="text-muted-foreground" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" class="w-80 gap-2 p-2" @open-auto-focus="onOpen">
      <SegmentedControl v-model="list" :options="LISTS" block aria-label="Liste" />
      <InputGroup>
        <InputGroupInput
          id="spell-word"
          v-model="typed"
          :placeholder="list === 'dictionary' ? 'Wort aufnehmen' : 'Wort ignorieren'"
          aria-label="Neues Wort"
          autocomplete="off"
          spellcheck="false"
          :aria-invalid="(!!typed.trim() && !valid) || undefined"
          @keydown.enter.prevent="add"
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" :disabled="!valid" aria-label="Hinzufügen" v-tooltip="'Hinzufügen'" @click="add"><PlusIcon /></InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <ul v-if="shown.length" class="-mx-1 max-h-64 overflow-y-auto">
        <li v-for="word in shown" :key="word" class="group flex items-center gap-2 rounded-md py-0.5 pr-0.5 pl-2 text-sm hover:bg-muted/50">
          <span class="min-w-0 flex-1 truncate">{{ word }}</span>
          <Button
            variant="ghost"
            size="icon-xs"
            class="text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            :aria-label="`„${word}“ entfernen`"
            v-tooltip="'Entfernen'"
            @click="remove(word)"
          >
            <XIcon />
          </Button>
        </li>
      </ul>
      <p v-else class="px-2 py-3 text-center text-3sm text-muted-foreground">
        {{ list === 'dictionary' ? 'Noch keine Wörter aufgenommen.' : 'Noch keine Wörter ignoriert.' }}
      </p>
    </PopoverContent>
  </Popover>
</template>
