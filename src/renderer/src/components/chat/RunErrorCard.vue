<script setup lang="ts">
import { CheckIcon, ChevronRightIcon, CircleAlertIcon, CopyIcon, RotateCwIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, ref } from 'vue'
import type { ProviderId } from '@shared/chat'
import { PROVIDERS } from '@shared/providers'
import { Button } from '@/components/ui/button'
import { attempt } from '@/lib/errors'
import { runErrorParts } from '@/lib/run-error'
import { cn } from '@/lib/utils'

/**
 * The CLI ended with an error: which one and its first words, the rest of what it wrote (often a page of
 * stderr) folded, and the way on: the text to pass on, the CLI anew, or its settings.
 */
const props = defineProps<{ error: string; provider: ProviderId; restarting?: boolean; settings?: boolean }>()
const emit = defineEmits<{ restart: []; settings: [] }>()

const parts = computed(() => runErrorParts(props.error))
const open = ref(false)

const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
async function copy(): Promise<void> {
  const done = await attempt(() => navigator.clipboard.writeText(props.error).then(() => true), 'Konnte nicht kopiert werden')
  if (!done) return
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = false), 1200)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <section role="alert" class="my-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-sm">
    <h3 class="flex items-center gap-2 font-medium">
      <CircleAlertIcon class="size-4 shrink-0 text-destructive" />
      {{ PROVIDERS[provider].name }} wurde mit einem Fehler beendet
    </h3>
    <p class="selectable mt-1 pl-6 text-2sm wrap-anywhere text-muted-foreground">{{ parts.summary }}</p>
    <div v-if="parts.details" class="mt-1.5 pl-6">
      <button
        type="button"
        class="-ml-1 flex items-center gap-1 rounded-md px-1 text-3sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        :aria-expanded="open"
        @click="open = !open"
      >
        <ChevronRightIcon :class="cn('size-3.5 transition-transform', open && 'rotate-90')" />
        Details
      </button>
      <pre v-if="open" class="selectable mt-1.5 max-h-72 overflow-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-3sm wrap-anywhere whitespace-pre-wrap">{{ parts.details }}</pre>
    </div>
    <div class="mt-2.5 flex flex-wrap gap-1.5 pl-6">
      <Button variant="outline" size="xs" :disabled="restarting" @click="emit('restart')">
        <RotateCwIcon data-icon="inline-start" :class="cn(restarting && 'animate-spin')" />
        Chat neu starten
      </Button>
      <Button variant="ghost" size="xs" @click="copy">
        <CheckIcon v-if="copied" data-icon="inline-start" />
        <CopyIcon v-else data-icon="inline-start" />
        {{ copied ? 'Kopiert' : 'Kopieren' }}
      </Button>
      <Button v-if="settings" variant="ghost" size="xs" @click="emit('settings')">Einstellungen › CLIs</Button>
    </div>
  </section>
</template>
