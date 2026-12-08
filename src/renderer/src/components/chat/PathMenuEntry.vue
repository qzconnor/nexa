<script setup lang="ts">
import { CopyIcon, ExternalLinkIcon, FolderOpenIcon, SearchIcon } from '@lucide/vue'
import { computed } from 'vue'
import { ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from '@/components/ui/context-menu'
import { useOpenFile } from '@/composables/useOpenFile'
import type { ShownPath } from '@/lib/chat-menu'
import { attempt } from '@/lib/errors'
import { fileIcon } from '@/lib/file-icons'
import { fileManagerLabel } from '@/lib/platform'
import { cn } from '@/lib/utils'

/**
 * One path of a menu (PathMenuItems): its name and place, and beside it what can be done with it. One
 * that is gone says so and offers the nearest folder above it that is there.
 */
const props = defineProps<{ path: ShownPath }>()

const openFile = useOpenFile()
const icon = computed(() => fileIcon(props.path.name, { dir: props.path.kind === 'dir', link: false, broken: false }))
const full = computed(() => props.path.absolute ?? props.path.text)
const nearestName = computed(() => {
  const nearest = props.path.nearest
  return nearest ? nearest.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || nearest : ''
})
const copy = (text: string) => void attempt(() => navigator.clipboard.writeText(text), 'Konnte nicht kopiert werden')
const openFolder = (path: string) => void attempt(() => window.api.app.openPath(path), 'Ordner konnte nicht geöffnet werden')
const showItem = (path: string) => void attempt(() => window.api.app.showItem(path), `Konnte nicht im ${fileManagerLabel} gezeigt werden`)
</script>

<template>
  <ContextMenuSub>
    <ContextMenuSubTrigger :title="path.gone ? `${full} (nicht mehr vorhanden)` : full">
      <component :is="icon.icon" :class="cn('size-4', icon.class, path.gone && 'opacity-50')" />
      <span :class="cn('truncate font-mono text-[0.78rem]', path.where ? 'max-w-[60%] shrink-0' : 'min-w-0 flex-1', path.gone && 'text-muted-foreground')">{{
        path.name
      }}</span>
      <span v-if="path.gone" class="shrink-0 rounded bg-muted px-1 text-[0.65rem] text-muted-foreground">fehlt</span>
      <span v-if="path.where" class="min-w-0 flex-1 truncate font-mono text-[0.7rem] text-muted-foreground">{{ path.where }}</span>
    </ContextMenuSubTrigger>
    <ContextMenuSubContent class="w-max max-w-80 min-w-56">
      <template v-if="path.kind && path.absolute">
        <ContextMenuItem v-if="path.kind === 'file'" @select="openFile(path.absolute)"><ExternalLinkIcon /> Mit Standardprogramm öffnen</ContextMenuItem>
        <ContextMenuItem v-else @select="openFolder(path.absolute)"><FolderOpenIcon /> Im {{ fileManagerLabel }} öffnen</ContextMenuItem>
        <ContextMenuItem @select="showItem(path.absolute)"><SearchIcon /> Im {{ fileManagerLabel }} zeigen</ContextMenuItem>
        <ContextMenuSeparator />
      </template>
      <template v-else-if="path.gone">
        <ContextMenuLabel class="px-2 text-[0.7rem] font-normal">Nicht mehr vorhanden</ContextMenuLabel>
        <ContextMenuItem v-if="path.nearest" :title="path.nearest" @select="openFolder(path.nearest)">
          <FolderOpenIcon /> <span class="truncate">Ordner „{{ nearestName }}“ öffnen</span>
        </ContextMenuItem>
        <ContextMenuSeparator />
      </template>
      <ContextMenuItem @select="copy(full)"><CopyIcon /> Pfad kopieren</ContextMenuItem>
      <ContextMenuItem v-if="path.relative" @select="copy(path.relative)"><CopyIcon /> Relativen Pfad kopieren</ContextMenuItem>
    </ContextMenuSubContent>
  </ContextMenuSub>
</template>
