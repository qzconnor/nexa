<script setup lang="ts">
import { CheckIcon } from '@lucide/vue'
import { computed } from 'vue'
import type { Question } from '@shared/chat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useAnswerDraftsStore } from '@/stores/answer-drafts'

/**
 * Questions of the agent, each with its options (one or several) and a free answer. What is picked and
 * typed stays with the question (`draftKey`, stores/answer-drafts.ts) when its chat leaves the screen.
 */
const props = defineProps<{ questions: Question[]; draftKey: string; busy?: boolean }>()
const emit = defineEmits<{ submit: [answers: Record<string, string[]>] }>()

const drafts = useAnswerDraftsStore()
const picked = drafts.draft(props.draftKey, 'picked', (): Record<string, string[]> => Object.fromEntries(props.questions.map((q) => [q.id, []])))
const other = drafts.draft(props.draftKey, 'other', (): Record<string, string> => Object.fromEntries(props.questions.map((q) => [q.id, ''])))

function toggle(q: Question, label: string): void {
  const list = picked[q.id]
  if (q.multiSelect) {
    const at = list.indexOf(label)
    if (at >= 0) list.splice(at, 1)
    else list.push(label)
  } else {
    picked[q.id] = list[0] === label ? [] : [label]
    other[q.id] = ''
  }
}

function answersOf(q: Question): string[] {
  const free = other[q.id].trim()
  if (q.multiSelect) return free ? [...picked[q.id], free] : [...picked[q.id]]
  return free ? [free] : [...picked[q.id]]
}

const complete = computed(() => props.questions.every((q) => answersOf(q).length > 0))

function submit(): void {
  if (!complete.value) return
  emit('submit', Object.fromEntries(props.questions.map((q) => [q.id, answersOf(q)])))
}
</script>

<template>
  <form class="flex flex-col gap-4" @submit.prevent="submit">
    <fieldset v-for="q in questions" :key="q.id" class="flex flex-col gap-2">
      <legend class="mb-1 flex items-center gap-2">
        <span v-if="q.header" class="rounded bg-primary/12 px-1.5 py-0.5 text-[0.7rem] font-medium text-primary">{{ q.header }}</span>
        <span class="text-[0.9rem]">{{ q.question }}</span>
      </legend>
      <!-- One below the other: labels and descriptions read as sentences, side by side they wrapped early. -->
      <div class="flex flex-col gap-1.5">
        <button
          v-for="option in q.options"
          :key="option.label"
          type="button"
          :class="
            cn(
              'flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors hover:bg-muted/60',
              picked[q.id].includes(option.label) && 'border-primary bg-primary/8',
            )
          "
          :aria-pressed="picked[q.id].includes(option.label)"
          @click="toggle(q, option.label)"
        >
          <span
            :class="
              cn(
                'mt-0.5 flex size-4 shrink-0 items-center justify-center border',
                q.multiSelect ? 'rounded' : 'rounded-full',
                picked[q.id].includes(option.label) && 'border-primary bg-primary text-primary-foreground',
              )
            "
          >
            <CheckIcon v-if="picked[q.id].includes(option.label)" class="size-3" stroke-width="3" />
          </span>
          <span class="flex min-w-0 flex-col">
            <span class="text-[0.86rem] font-medium">{{ option.label }}</span>
            <span v-if="option.description" class="text-[0.78rem] text-muted-foreground">{{ option.description }}</span>
          </span>
        </button>
      </div>
      <Input
        v-if="q.allowOther || q.options.length === 0"
        v-model="other[q.id]"
        :type="q.secret ? 'password' : 'text'"
        :placeholder="q.options.length ? 'Andere Antwort …' : 'Antwort …'"
        class="h-8 text-sm"
        @input="!q.multiSelect && other[q.id].trim() && (picked[q.id] = [])"
      />
    </fieldset>
    <div class="flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" :disabled="busy || !complete">Antworten</Button>
      <!-- What the card adds to the answers (InteractionStop). -->
      <slot name="actions" />
    </div>
  </form>
</template>
