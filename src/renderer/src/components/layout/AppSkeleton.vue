<script setup lang="ts">
import {
  ArrowUpIcon,
  BellIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  FolderIcon,
  FolderPlusIcon,
  InboxIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  ShapesIcon,
  SquarePenIcon,
} from '@lucide/vue'
import AppLogo from '@/components/common/AppLogo.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { isChatWindow } from '@/lib/chat-window'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'

/**
 * The window while the start loads the chats, projects and CLIs: the app itself, with its logo, icons
 * and fields in place and bars for its texts, so nothing moves when it comes. Laid out as in TitleBar,
 * Sidebar, SidebarProject, HomeView and Composer: a change of their layout belongs here too.
 *
 * No text at all, not even what never changes: the first one makes the browser load fonts, and the
 * window shows only after that. The bars are as wide as the texts they stand for.
 */
const ui = useUiStore()
const sidebar = ui.sidebarOpen && !isChatWindow
const compact = ui.compactNavAtStart
const PAGES = [
  { icon: InboxIcon, width: 'w-[5.1rem]' },
  { icon: ShapesIcon, width: 'w-[3.9rem]' },
  { icon: CalendarClockIcon, width: 'w-[3.25rem]' },
  { icon: ChartColumnIcon, width: 'w-[4.2rem]' },
]
/** Projects of different lengths, so it reads as a list. */
const PROJECTS = ['w-24', 'w-32', 'w-20', 'w-28', 'w-16', 'w-24', 'w-20', 'w-32']
</script>

<template>
  <div class="h-full" role="status" aria-label="Nexa wird geladen">
    <div class="flex h-full flex-col" :style="ui.sidebarStyle" aria-hidden="true" inert>
      <div class="app-drag flex h-(--titlebar-height) shrink-0 items-center gap-1 pr-(--caption-buttons-width) pl-3">
        <div
          :class="
            cn('flex items-center', sidebar ? 'min-w-max shrink-[1000] basis-[calc(var(--sidebar-width)-0.75rem)]' : 'shrink-0')
          "
        >
          <div class="flex items-center gap-2.5">
            <AppLogo class="size-5" />
            <Skeleton class="h-3.5 w-9" />
          </div>
          <Button v-if="!isChatWindow" variant="ghost" size="icon-sm" class="ml-2 text-muted-foreground"><PanelLeftIcon /></Button>
        </div>
        <div
          v-if="!isChatWindow"
          class="grid h-full w-max min-w-0 flex-auto grid-cols-[minmax(0,1fr)_minmax(11rem,min(30rem,42%))_minmax(max-content,1fr)] items-center gap-2"
        >
          <div />
          <div
            class="@container flex h-7 w-full [contain-intrinsic-inline-size:22rem] min-w-0 items-center gap-2 rounded-lg bg-foreground/5 px-2.5 text-muted-foreground ring-1 ring-foreground/10"
          >
            <SearchIcon class="size-3.5 shrink-0" />
            <span class="flex min-w-0 flex-1 justify-center"><Skeleton class="h-3 w-48 max-w-full" /></span>
            <Skeleton class="h-3 w-24 shrink-0 @max-[17rem]:hidden" />
          </div>
          <div class="mr-2 flex items-center justify-end gap-1">
            <Skeleton class="mr-2 h-3 w-48" />
            <Button variant="ghost" size="icon-sm" class="text-muted-foreground"><BellIcon /></Button>
          </div>
        </div>
      </div>
      <div class="flex min-h-0 flex-1">
        <div v-if="sidebar" class="flex h-full w-(--sidebar-width) shrink-0 flex-col">
          <div :class="cn('flex flex-col p-2', compact ? 'gap-1.5' : 'gap-1')">
            <Button :variant="compact ? 'outline' : 'ghost'" class="justify-start gap-2 bg-sidebar-accent px-2.5 dark:bg-sidebar-accent">
              <SquarePenIcon />
              <Skeleton class="h-3.5 w-[4.6rem]" />
            </Button>
            <div v-if="compact" class="grid grid-cols-4 gap-1">
              <Button v-for="page in PAGES" :key="page.width" variant="ghost" class="px-0 text-muted-foreground"><component :is="page.icon" /></Button>
            </div>
            <template v-else>
              <Button v-for="page in PAGES" :key="page.width" variant="ghost" class="justify-start gap-2 px-2.5">
                <component :is="page.icon" />
                <Skeleton :class="cn('h-3.5', page.width)" />
              </Button>
            </template>
          </div>
          <div class="px-2 pt-1 pb-1">
            <div class="flex h-[24px] items-center rounded-lg bg-muted p-[2px]">
              <span v-for="i in 2" :key="i" class="flex flex-1 justify-center"><Skeleton class="h-2.5 w-11 bg-foreground/10" /></span>
            </div>
          </div>
          <!-- The same gutter as the list's. -->
          <div class="min-h-0 flex-1 overflow-hidden pb-2 pl-2 [scrollbar-gutter:stable]">
            <div class="flex items-center gap-1 pt-2.5 pr-1 pb-1 pl-2">
              <span class="flex-1"><Skeleton class="h-2.5 w-15" /></span>
              <Button variant="ghost" size="icon-xs"><FolderPlusIcon /></Button>
            </div>
            <div v-for="(width, i) in PROJECTS" :key="i" class="mb-0.5 flex items-center gap-1.5 px-2 py-1.5 text-[0.85rem]">
              <FolderIcon class="size-3.5 shrink-0 text-muted-foreground" />
              <span class="flex h-[1lh] items-center"><Skeleton :class="cn('h-3', width)" /></span>
            </div>
          </div>
          <div class="flex flex-col gap-0.5 p-2">
            <Button variant="ghost" class="justify-start gap-2 px-2.5"><SettingsIcon /> <Skeleton class="h-3.5 w-[5.5rem]" /></Button>
          </div>
        </div>
        <!-- As SidebarRail, whose chats come with the rest. -->
        <div v-else-if="!isChatWindow" class="flex h-full w-(--sidebar-rail-width) shrink-0 flex-col items-center gap-1 py-2">
          <Button variant="outline" size="icon" class="bg-sidebar-accent dark:bg-sidebar-accent"><SquarePenIcon /></Button>
          <Button v-for="page in PAGES" :key="page.width" variant="ghost" size="icon" class="text-muted-foreground"><component :is="page.icon" /></Button>
          <div class="flex-1" />
          <Button variant="ghost" size="icon"><SettingsIcon /></Button>
        </div>
        <div :class="cn('flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-t bg-surface', !isChatWindow && 'rounded-tl-xl border-l')">
          <div v-if="!isChatWindow" class="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-6 py-10">
            <div class="flex flex-col items-center gap-3 text-center">
              <AppLogo class="size-12" />
              <div class="flex h-[1lh] items-center text-2xl"><Skeleton class="h-6 w-55" /></div>
              <div class="flex h-[1lh] max-w-full items-center text-sm"><Skeleton class="h-3.5 w-170 max-w-full" /></div>
            </div>
            <div class="flex flex-col gap-2">
              <Button variant="outline" size="sm" class="w-fit gap-2 bg-card/60">
                <FolderIcon class="text-muted-foreground" />
                <Skeleton class="h-3 w-40" />
              </Button>
              <div class="flex flex-col rounded-2xl border bg-card shadow-lg shadow-black/5">
                <div class="flex min-h-12 px-4 pt-3.5 pb-2 text-[0.95rem] leading-relaxed">
                  <span class="flex h-[1lh] items-center"><Skeleton class="h-3.5 w-56" /></span>
                </div>
                <div class="flex items-center gap-1 px-2 pb-2">
                  <Button variant="ghost" size="icon-sm" class="text-muted-foreground"><PlusIcon /></Button>
                  <Skeleton class="ml-2 h-3 w-24" />
                  <Button size="icon-sm" disabled class="ml-auto rounded-full"><ArrowUpIcon /></Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
