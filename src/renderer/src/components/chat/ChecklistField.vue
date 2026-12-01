<script setup lang="ts">
import { computed, ref } from 'vue'
import type { FormField } from '@shared/chat'
import { foldText } from '@shared/search'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'

/**
 * A long list to tick off in a form (a checklist of `ask_user` or of Nexa's manage tools, e.g. a hundred
 * files for the recycle bin): it scrolls, filters, and ticks all or none of what the filter shows.
 */
const props = defineProps<{ field: FormField; id: string }>()
const model = defineModel<string[]>({ required: true })

const query = ref('')
const rows = computed(() => (props.field.options ?? []).map((value, i) => ({ value, detail: props.field.details?.[i] ?? '' })))
const shown = computed(() => {
  const words = foldText(query.value).split(/\s+/).filter(Boolean)
  if (!words.length) return rows.value
  return rows.value.filter((row) => {
    const text = foldText(`${row.value} ${row.detail}`)
    return words.every((word) => text.includes(word))
  })
})
// A set: with two thousand rows, looking each up in the list made every tick slow.
const ticked = computed(() => new Set(model.value))
const filtered = computed(() => shown.value.length < rows.value.length)

function set(values: readonly string[], on: boolean): void {
  const next = new Set(model.value)
  for (const value of values) {
    if (on) next.add(value)
    else next.delete(value)
  }
  // In the order of the rows, not of the clicks.
  model.value = (props.field.options ?? []).filter((option) => next.has(option))
}
</script>

<template>
  <div class="flex flex-col gap-1.5 rounded-md border bg-background/40 p-2">
    <div class="flex items-center gap-1.5">
      <Input
        v-if="rows.length > 8"
        v-model="query"
        placeholder="Filtern"
        class="h-7 min-w-0 flex-1 bg-background/60 text-[0.8rem]"
        :aria-label="`${field.label} filtern`"
      />
      <span class="ml-auto shrink-0 px-1 text-[0.75rem] text-muted-foreground tabular-nums">{{ model.length }} von {{ rows.length }}</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="h-7 px-2 text-[0.75rem]"
        :title="filtered ? 'Alle gefilterten abhaken' : 'Alle abhaken'"
        @click="set(shown.map((row) => row.value), true)"
      >
        Alle
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="h-7 px-2 text-[0.75rem]"
        :title="filtered ? 'Bei allen gefilterten den Haken entfernen' : 'Alle Haken entfernen'"
        @click="set(shown.map((row) => row.value), false)"
      >
        Keine
      </Button>
    </div>
    <div :id="id" class="flex max-h-80 flex-col gap-0.5 overflow-y-auto pr-1">
      <label v-for="row in shown" :key="row.value" class="flex cursor-pointer items-start gap-2 rounded px-1 py-1 text-[0.85rem] hover:bg-accent/40">
        <Checkbox class="mt-0.5" :model-value="ticked.has(row.value)" @update:model-value="(on) => set([row.value], on === true)" />
        <span class="flex min-w-0 flex-col">
          <span class="break-all">{{ row.value }}</span>
          <span v-if="row.detail" class="break-all text-[0.75rem] text-muted-foreground">{{ row.detail }}</span>
        </span>
      </label>
      <span v-if="!shown.length" class="px-1 py-2 text-[0.8rem] text-muted-foreground">Keine Zeile passt zum Filter.</span>
    </div>
  </div>
</template>
