<script setup lang="ts">
import { UserIcon, UsersIcon } from '@lucide/vue'
import { cn } from '@/lib/utils'

/** „Allein“ or „Team“: whether the agent of a chat looks for parts to give to helpers (`SessionMeta.team`). */
defineProps<{ disabled?: boolean }>()
const team = defineModel<boolean>({ required: true })

const CHOICES = [
  { value: false, label: 'Allein', icon: UserIcon, tip: 'Der Agent arbeitet selbst. Helfer startet er nur, wenn du ihn darum bittest.' },
  { value: true, label: 'Team', icon: UsersIcon, tip: 'Der Agent sucht Teile, die Helfer übernehmen können, und schlägt sie dir vor.' },
]
</script>

<template>
  <div role="group" aria-label="Allein oder im Team" class="flex shrink-0 items-center gap-0.5 rounded-lg border bg-card/60 p-0.5">
    <button
      v-for="choice in CHOICES"
      :key="choice.label"
      type="button"
      :aria-pressed="team === choice.value"
      :disabled="disabled"
      v-tooltip="choice.tip"
      :class="
        cn(
          'flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors outline-none enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50',
          team === choice.value && 'bg-accent text-foreground',
        )
      "
      @click="team = choice.value"
    >
      <component :is="choice.icon" class="size-3.5" />
      {{ choice.label }}
    </button>
  </div>
</template>
