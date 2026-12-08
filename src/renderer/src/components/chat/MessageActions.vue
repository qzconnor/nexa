<script setup lang="ts">
import { CheckIcon, CopyIcon } from '@lucide/vue'
import { onBeforeUnmount, ref } from 'vue'
import { Button } from '@/components/ui/button'

/**
 * Beside a prompt or an answer: copying its text as it was written (markdown). Shown on hover and while
 * it has the keyboard; when it came and the rest is in its menu on right-click (MessageMenu).
 */
const props = defineProps<{ text: string; label: string }>()

const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
async function copy(): Promise<void> {
  await navigator.clipboard.writeText(props.text)
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = false), 1200)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <span class="flex items-center text-muted-foreground">
    <Button variant="ghost" size="icon-xs" :aria-label="label" v-tooltip="copied ? 'Kopiert' : label" @click="copy">
      <CheckIcon v-if="copied" />
      <CopyIcon v-else />
    </Button>
  </span>
</template>
