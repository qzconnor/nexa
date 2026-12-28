<script setup lang="ts">
import { ChevronRightIcon, CircleHelpIcon, SearchIcon } from '@lucide/vue'
import { ListboxContent, ListboxFilter, ListboxItem, ListboxRoot } from 'reka-ui'
import { computed } from 'vue'
import { SHORTCUTS, type ShortcutId } from '@shared/shortcuts'
import { Button } from '@/components/ui/button'
import { useShortcutKeys } from '@/lib/shortcut-keys'
import { useUiStore } from '@/stores/ui'

/** The help mode of the quick open (`?`): what each prefix does; choosing one types it. Below, the app's shortcuts. */
const query = defineModel<string>('query', { required: true })

const { keysOf } = useShortcutKeys()
const MODES = computed(() => [
  { prefix: '', label: 'Chats und Projekte suchen', detail: 'Titel, Projekte und der Verlauf der Chats', shortcut: keysOf('chats'), icon: SearchIcon },
  { prefix: '>', label: 'Befehle anzeigen und ausführen', detail: 'Aktionen, der offene Chat, Einstellungen', shortcut: keysOf('commands'), icon: ChevronRightIcon },
  { prefix: '?', label: 'Hilfe', detail: 'Diese Liste', shortcut: '', icon: CircleHelpIcon },
])

/** Every shortcut but the two above: those a tooltip or menu can't show (Strg+Tab, Strg+1–9) included. */
const KEYS = computed(() =>
  (Object.keys(SHORTCUTS) as ShortcutId[])
    .filter((id) => id !== 'chats' && id !== 'commands' && keysOf(id))
    .map((id) => ({ label: SHORTCUTS[id].label, keys: keysOf(id) })),
)

const ui = useUiStore()
function customize(): void {
  ui.paletteOpen = false
  ui.openSettings('shortcuts')
}
</script>

<template>
  <ListboxRoot highlight-on-hover class="flex min-h-0 flex-col">
    <div class="flex items-center gap-2.5 border-b px-3.5">
      <CircleHelpIcon class="size-4 shrink-0 text-muted-foreground" />
      <ListboxFilter
        v-model="query"
        auto-focus
        aria-label="Suchmodus wählen"
        spellcheck="false"
        class="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none"
      />
    </div>
    <ListboxContent class="p-1.5 outline-none">
      <ListboxItem
        v-for="mode in MODES"
        :key="mode.prefix || 'none'"
        :value="mode.prefix || 'none'"
        class="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 outline-none select-none data-highlighted:bg-accent"
        @select="query = mode.prefix"
      >
        <component :is="mode.icon" class="size-4 shrink-0 text-muted-foreground" />
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-sm">
            {{ mode.label }}
            <span v-if="mode.prefix" class="ml-1 font-mono text-muted-foreground">{{ mode.prefix }}</span>
          </span>
          <span class="truncate text-xs text-muted-foreground">{{ mode.detail }}</span>
        </span>
        <span v-if="mode.shortcut" class="shrink-0 text-xs text-muted-foreground">{{ mode.shortcut }}</span>
      </ListboxItem>
    </ListboxContent>
    <!-- Only to read: nothing to pick, so outside the list. -->
    <section class="border-t px-3.5 pt-2.5 pb-3" aria-label="Tastenkürzel">
      <div class="mb-1.5 flex items-center justify-between">
        <h3 class="text-xs font-medium text-muted-foreground">Tastenkürzel</h3>
        <Button variant="ghost" size="xs" class="-mr-2 text-muted-foreground" @click="customize">Anpassen …</Button>
      </div>
      <dl class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-3sm">
        <template v-for="shortcut in KEYS" :key="shortcut.keys">
          <dt class="truncate">{{ shortcut.label }}</dt>
          <dd class="text-right text-xs text-muted-foreground tabular-nums">{{ shortcut.keys }}</dd>
        </template>
      </dl>
    </section>
  </ListboxRoot>
</template>
