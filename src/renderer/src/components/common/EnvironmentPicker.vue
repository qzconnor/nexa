<script setup lang="ts">
import { CheckIcon, ChevronDownIcon, LaptopIcon, SquareTerminalIcon } from '@lucide/vue'
import { ref } from 'vue'
import type { WslDistroInfo } from '@shared/wsl'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

/**
 * Where a new chat runs, beside the project on the start page: this computer, or a WSL distribution.
 * A chat in a folder of a distribution (`\\wsl.localhost\<distro>\…`) runs its CLI there; the choice
 * narrows the projects to that environment and opens the folder dialog in it.
 */
defineProps<{
  /** The distribution, null for this computer. */
  environment: string | null
  distros: WslDistroInfo[]
}>()
const emit = defineEmits<{ select: [distro: string | null] }>()

const open = ref(false)

function choose(distro: string | null): void {
  open.value = false
  emit('select', distro)
}

const rowClass = 'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none select-none hover:bg-accent focus-visible:bg-accent'
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button variant="outline" size="sm" class="min-w-0 shrink-0 gap-2 bg-card/60" v-tooltip="environment ? `Chats laufen in WSL (${environment})` : 'Chats laufen auf diesem Computer'">
        <SquareTerminalIcon v-if="environment" class="text-muted-foreground" />
        <LaptopIcon v-else class="text-muted-foreground" />
        <span class="max-w-40 truncate">{{ environment ? `WSL · ${environment}` : 'Dieser Computer' }}</span>
        <ChevronDownIcon class="opacity-60" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" class="w-64 p-1">
      <p class="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">Lokal</p>
      <button type="button" :class="rowClass" @click="choose(null)">
        <LaptopIcon class="size-4 text-muted-foreground" />
        <span class="flex-1">Dieser Computer</span>
        <CheckIcon v-if="!environment" class="size-4 text-muted-foreground" />
      </button>
      <p class="mt-1 border-t px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">WSL</p>
      <button v-for="d in distros" :key="d.name" type="button" :class="rowClass" @click="choose(d.name)">
        <SquareTerminalIcon class="size-4 text-muted-foreground" />
        <span class="min-w-0 flex-1 truncate">{{ d.name }}</span>
        <span v-if="d.version === 1" class="text-xs text-muted-foreground">WSL 1</span>
        <span v-else-if="d.isDefault" class="text-xs text-muted-foreground">Standard</span>
        <CheckIcon v-if="environment?.toLowerCase() === d.name.toLowerCase()" class="size-4 text-muted-foreground" />
      </button>
    </PopoverContent>
  </Popover>
</template>
