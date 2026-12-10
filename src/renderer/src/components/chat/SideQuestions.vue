<script setup lang="ts">
import { CheckIcon, CopyIcon, MessageCircleQuestionIcon, XIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, ref } from 'vue'
import type { ProviderId } from '@shared/chat'
import { PROVIDERS } from '@shared/providers'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useDevice } from '@/stores/device'
import { sideQuestionKey, useSideQuestionsStore, type SideQuestion } from '@/stores/side-questions'
import Markdown from './Markdown.vue'

/**
 * Above the composer: the chat's side questions (`/btw`) with their answers. Neither goes into the
 * history or the agent's context; they stay until closed, or until the window goes.
 */
const props = defineProps<{ sessionId: string; provider: ProviderId }>()

const store = useSideQuestionsStore()
const device = useDevice()
const key = computed(() => sideQuestionKey(device, props.sessionId))
const questions = computed(() => store.list(key.value))
const name = computed(() => PROVIDERS[props.provider].name)

const copied = ref<number | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
async function copy(question: SideQuestion): Promise<void> {
  if (!question.answer) return
  await navigator.clipboard.writeText(question.answer.text)
  copied.value = question.id
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = null), 1200)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <TransitionGroup
    tag="div"
    enter-from-class="translate-y-1 opacity-0"
    leave-to-class="translate-y-1 opacity-0"
    enter-active-class="transition duration-200"
    leave-active-class="transition duration-150"
  >
    <section v-for="question in questions" :key="question.id" class="frost-backing pointer-events-auto mb-2 rounded-xl" aria-label="Nebenfrage">
      <div class="rounded-xl border bg-card/50 px-3 py-2 text-[0.85rem] leading-snug shadow-sm backdrop-blur-lg">
        <div class="flex items-start gap-2">
          <MessageCircleQuestionIcon class="mt-0.5 size-3.5 shrink-0 text-primary" />
          <p class="min-w-0 flex-1">
            <span class="font-medium">Nebenfrage</span>
            <span class="text-muted-foreground"> · nicht im Verlauf</span>
            <span class="selectable mt-0.5 line-clamp-2 block text-muted-foreground">{{ question.question }}</span>
          </p>
          <Button
            v-if="question.answer"
            variant="ghost"
            size="icon-xs"
            :aria-label="copied === question.id ? 'Kopiert' : 'Antwort kopieren'"
            v-tooltip="copied === question.id ? 'Kopiert' : 'Antwort kopieren'"
            @click="copy(question)"
          >
            <CheckIcon v-if="copied === question.id" />
            <CopyIcon v-else />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Schließen" v-tooltip="'Schließen'" @click="store.dismiss(key, question.id)">
            <XIcon />
          </Button>
        </div>
        <div class="mt-1.5 max-h-64 overflow-y-auto pl-5.5">
          <p v-if="question.error" class="text-destructive">{{ question.error }}</p>
          <Markdown v-else-if="question.answer" :text="question.answer.text" class="selectable text-[0.88rem]" />
          <p v-else class="flex items-center gap-2 text-muted-foreground">
            <Spinner class="size-3.5" />
            {{ name }} antwortet …
          </p>
        </div>
      </div>
    </section>
  </TransitionGroup>
</template>
