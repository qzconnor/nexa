<script setup lang="ts">
import { CalendarIcon, CheckIcon, ChevronDownIcon } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import type { CompareSpec, RangeSpec } from '@shared/usage-dashboard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { dateFromInput, dateInputValue, presetLabel, RANGE_PRESETS, rangeText, type TimeRange } from '@/lib/usage-range'
import { cn } from '@/lib/utils'

/**
 * The stretch of the view and the one it is compared with: presets („Letzte 7 Tage“, „Dieser Monat“)
 * or days of the user's own, and for the comparison none, the stretch before, or days of one's own.
 */
const props = defineProps<{ range: RangeSpec; resolved: TimeRange; compare: CompareSpec; compareResolved: TimeRange | null }>()
const emit = defineEmits<{ range: [spec: RangeSpec]; compare: [spec: CompareSpec] }>()

const open = ref(false)
const from = ref('')
const to = ref('')
const compareFrom = ref('')
const compareTo = ref('')

watch(open, (now) => {
  if (!now) return
  from.value = dateInputValue(props.resolved.from)
  to.value = dateInputValue(props.resolved.to)
  const other = props.compareResolved ?? { from: props.resolved.from - (props.resolved.to - props.resolved.from) - 1, to: props.resolved.from - 1 }
  compareFrom.value = dateInputValue(other.from)
  compareTo.value = dateInputValue(other.to)
})

const customValid = computed(() => {
  const a = dateFromInput(from.value)
  const b = dateFromInput(to.value)
  return a !== null && b !== null && a <= b
})
const compareValid = computed(() => {
  const a = dateFromInput(compareFrom.value)
  const b = dateFromInput(compareTo.value)
  return a !== null && b !== null && a <= b
})

function pick(preset: RangeSpec['preset']): void {
  if (preset === 'custom') return
  emit('range', { preset })
}
function applyCustom(): void {
  if (!customValid.value) return
  emit('range', { preset: 'custom', from: dateFromInput(from.value)!, to: dateFromInput(to.value)! })
}
function applyCompare(): void {
  if (!compareValid.value) return
  emit('compare', { mode: 'custom', from: dateFromInput(compareFrom.value)!, to: dateFromInput(compareTo.value)! })
}

const label = computed(() => presetLabel(props.range, props.resolved))
const compareLabel = computed(() => (props.compareResolved ? `vs. ${rangeText(props.compareResolved)}` : null))
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button variant="outline" class="gap-2">
        <CalendarIcon data-icon="inline-start" />
        <span class="truncate">{{ label }}</span>
        <span v-if="compareLabel" class="hidden truncate text-xs text-muted-foreground lg:inline">{{ compareLabel }}</span>
        <ChevronDownIcon class="size-3.5 opacity-60" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" class="flex w-[min(34rem,calc(100vw-2rem))] gap-4 p-3">
      <div class="flex w-44 shrink-0 flex-col gap-0.5">
        <span class="px-2 pb-1 text-xs font-medium text-muted-foreground">Zeitraum</span>
        <button
          v-for="p in RANGE_PRESETS.filter((p) => p.value !== 'custom')"
          :key="p.value"
          type="button"
          :class="cn('flex items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', range.preset === p.value && 'bg-muted font-medium')"
          @click="pick(p.value)"
        >
          {{ p.label }}
          <CheckIcon v-if="range.preset === p.value" class="size-3.5" />
        </button>
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-4 border-l pl-4">
        <div class="flex flex-col gap-2">
          <span class="text-xs font-medium text-muted-foreground">Eigener Zeitraum</span>
          <div class="grid grid-cols-2 gap-2">
            <div class="flex flex-col gap-1">
              <Label for="range-from" class="text-xs">Von</Label>
              <Input id="range-from" v-model="from" type="date" class="h-8" />
            </div>
            <div class="flex flex-col gap-1">
              <Label for="range-to" class="text-xs">Bis</Label>
              <Input id="range-to" v-model="to" type="date" class="h-8" />
            </div>
          </div>
          <Button size="sm" variant="secondary" :disabled="!customValid" @click="applyCustom">Übernehmen</Button>
        </div>
        <div class="flex flex-col gap-2 border-t pt-3">
          <span class="text-xs font-medium text-muted-foreground">Vergleichen mit</span>
          <div class="flex flex-col gap-0.5">
            <button type="button" :class="cn('flex items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', compare.mode === 'none' && 'bg-muted font-medium')" @click="emit('compare', { mode: 'none' })">
              Kein Vergleich
              <CheckIcon v-if="compare.mode === 'none'" class="size-3.5" />
            </button>
            <button type="button" :class="cn('flex items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', compare.mode === 'previous' && 'bg-muted font-medium')" @click="emit('compare', { mode: 'previous' })">
              Vorheriger Zeitraum
              <CheckIcon v-if="compare.mode === 'previous'" class="size-3.5" />
            </button>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <Input v-model="compareFrom" type="date" class="h-8" aria-label="Vergleich von" />
            <Input v-model="compareTo" type="date" class="h-8" aria-label="Vergleich bis" />
          </div>
          <Button size="sm" :variant="compare.mode === 'custom' ? 'default' : 'secondary'" :disabled="!compareValid" @click="applyCompare">
            Mit diesen Tagen vergleichen
          </Button>
          <p v-if="compareResolved" class="text-xs text-muted-foreground">Verglichen wird mit {{ rangeText(compareResolved) }}.</p>
        </div>
      </div>
    </PopoverContent>
  </Popover>
</template>
