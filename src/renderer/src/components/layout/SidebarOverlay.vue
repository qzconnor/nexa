<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useShownDeviceStore } from '@/stores/device'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import Sidebar from './Sidebar.vue'

/**
 * The sidebar in a narrow window: over the page instead of beside it, which keeps its room. It goes
 * once it led somewhere, with a click beside it and with Esc.
 */
const ui = useUiStore()
const shown = useShownDeviceStore()
const close = () => (ui.sidebarOverlay = false)

watch(() => [ui.view, shown.device, useSessionsStore(shown.device).activeId, ui.homeProjectId, ui.settingsOpen, ui.paletteOpen], close)

/** The row of the chat that is open already leads nowhere new, but is as much a „there“ as the others. */
function onClick(event: MouseEvent): void {
  if (event.target instanceof Element && event.target.closest('[data-chat-row][aria-current]')) close()
}

// Before the chat's own Esc, which would stop the turn. A menu, dialog or field in it has it first.
useEventListener(
  window,
  'keydown',
  (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || document.querySelector('[role="menu"], [role="dialog"], [role="listbox"]')) return
    if (event.target instanceof Element && event.target.closest('input, textarea') && panel.value?.contains(event.target)) return
    event.preventDefault()
    event.stopPropagation()
    close()
  },
  { capture: true },
)

const panel = ref<HTMLElement | null>(null)
const before = document.activeElement
onMounted(() => panel.value?.focus({ preventScroll: true }))
onBeforeUnmount(() => {
  if (panel.value?.contains(document.activeElement) && before instanceof HTMLElement) before.focus({ preventScroll: true })
})
</script>

<template>
  <div class="absolute inset-0 z-40">
    <div class="absolute inset-0 bg-background/40 animate-in fade-in-0 duration-150" aria-hidden="true" @click="close" />
    <div
      ref="panel"
      tabindex="-1"
      class="absolute inset-y-0 left-0 rounded-r-xl border-r border-sidebar-border bg-(--surface-solid) shadow-xl outline-none animate-in slide-in-from-left-4 fade-in-0 duration-150"
      @click="onClick"
    >
      <Sidebar />
    </div>
  </div>
</template>
