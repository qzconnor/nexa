<script setup lang="ts">
import { ChevronRightIcon, FolderIcon, FolderOpenIcon } from '@lucide/vue'
import type { Component } from 'vue'
import { cn } from '@/lib/utils'

/**
 * The icon of a row that folds (a project, a folder, a group of projects): its folder, and in its place
 * the arrow while the mouse or the keyboard focus is on the row, which has the class `group/fold`. One
 * icon instead of two leaves the names more room and the list calmer.
 */
defineProps<{ open: boolean; /** Instead of the folder, open or not (a worktree's). */ icon?: Component }>()
</script>

<template>
  <span class="relative flex size-3.5 shrink-0 items-center justify-center text-muted-foreground" aria-hidden="true">
    <component
      :is="icon ?? (open ? FolderOpenIcon : FolderIcon)"
      class="size-3.5 transition-opacity group-hover/fold:opacity-0 group-has-focus-visible/fold:opacity-0"
    />
    <ChevronRightIcon
      :class="
        cn(
          'absolute inset-0 size-3.5 opacity-0 transition-[transform,opacity] group-hover/fold:opacity-100 group-has-focus-visible/fold:opacity-100',
          open && 'rotate-90',
        )
      "
    />
  </span>
</template>
