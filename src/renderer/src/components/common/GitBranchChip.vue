<script setup lang="ts">
import { CheckIcon, CloudIcon, FolderGit2Icon, GitBranchIcon, GitCommitHorizontalIcon } from '@lucide/vue'
import { computed, ref, type HTMLAttributes } from 'vue'
import type { GitBranchEntry, GitBranchList } from '@shared/files'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { Spinner } from '@/components/ui/spinner'
import { useGitBranch } from '@/composables/useGitBranch'
import { attempt, errorMessage } from '@/lib/errors'
import { formatAge } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useGitStore } from '@/stores/git'

/**
 * Git branch of the folder `cwd` as a chip, with the worktree icon when the folder is a linked worktree.
 * Resting on it lists the repository's branches (only to look at); a click opens the checked-out branch
 * on its remote's web page (GitHub, GitLab …), the repository's page while it isn't pushed. Hidden
 * without a folder, without git and outside a repository.
 */
const props = defineProps<{
  cwd: string | null
  /** For the wrapper that fades in and out: the place the chip takes in its bar. */
  class?: HTMLAttributes['class']
}>()

const git = useGitStore()
const repo = useGitBranch(() => props.cwd)
const branch = computed(() => repo.value?.branch ?? null)
/** Page of the repository on GitHub, GitLab …; null without a remote that has one. */
const webUrl = computed(() => repo.value?.webUrl ?? null)

/** Main checkout when the folder is a linked worktree of its repository; null otherwise. */
const mainWorktree = computed(() => repo.value?.mainWorktree ?? null)

const label = computed(() => (branch.value?.detached ? `Kein Branch ausgecheckt (Commit ${branch.value.name})` : `Git-Branch ${branch.value?.name}`))

async function openBranch(): Promise<void> {
  const dir = props.cwd
  if (!dir || !webUrl.value) return
  await attempt(async () => {
    const url = (await git.branchUrl(dir)) ?? webUrl.value
    if (url) await window.api.app.openExternal(url)
  }, 'Branch konnte nicht geöffnet werden')
}

// --- The list, read each time it opens ---------------------------------------------------------------

const list = ref<GitBranchList | null>(null)
const loading = ref(false)
const failed = ref<string | null>(null)
const now = ref(Date.now())

async function onOpen(open: boolean): Promise<void> {
  if (!open || !props.cwd) return
  const dir = props.cwd
  now.value = Date.now()
  loading.value = true
  failed.value = null
  try {
    const next = await git.branches(dir)
    if (props.cwd === dir) list.value = next
  } catch (error) {
    failed.value = errorMessage(error)
  } finally {
    loading.value = false
  }
}

function track(entry: GitBranchEntry): string | null {
  if (entry.gone) return 'Remote-Branch gelöscht'
  const parts = [entry.ahead && `${entry.ahead}↑`, entry.behind && `${entry.behind}↓`].filter(Boolean)
  return parts.length ? parts.join(' ') : null
}

const hint = computed(() => {
  if (!webUrl.value) return 'Kein Remote mit Webseite'
  return `Klicken öffnet den Branch auf ${webUrl.value.replace(/^https?:\/\//, '').split('/')[0]}`
})
</script>

<template>
  <Transition
    enter-from-class="opacity-0"
    leave-to-class="opacity-0"
    enter-active-class="transition-opacity duration-200"
    leave-active-class="transition-opacity duration-150"
  >
    <!-- Wrapper element: Transition needs one root, the hover card renders trigger + portal. -->
    <div v-if="branch" :class="cn('flex justify-end', props.class)">
      <HoverCard :open-delay="350" :close-delay="150" @update:open="onOpen">
        <HoverCardTrigger as-child>
          <!-- Looks like the usage button in the title bar; a label only while the repository has no web page. -->
          <component
            :is="webUrl ? 'button' : 'div'"
            :type="webUrl ? 'button' : undefined"
            :aria-label="webUrl ? `${label}, im Browser öffnen` : label"
            :class="
              cn(
                'app-no-drag flex h-7 min-w-0 items-center gap-1.5 rounded-[min(var(--radius-md),12px)] border border-border bg-background/40 px-2.5 text-3sm text-muted-foreground outline-none dark:border-input dark:bg-input/30',
                webUrl &&
                  'transition-all hover:bg-muted hover:text-foreground active:translate-y-px focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:bg-input/50',
              )
            "
            @click="openBranch"
          >
            <!-- In a worktree its icon wins: a detached HEAD still shows by the hash in mono. -->
            <FolderGit2Icon v-if="mainWorktree" class="size-3.5 shrink-0" />
            <GitCommitHorizontalIcon v-else-if="branch.detached" class="size-3.5 shrink-0" />
            <GitBranchIcon v-else class="size-3.5 shrink-0" />
            <span :class="cn('truncate font-medium text-foreground', branch.detached && 'font-mono')">
              {{ branch.name }}
            </span>
          </component>
        </HoverCardTrigger>
        <HoverCardContent side="bottom" align="end" class="flex w-80 flex-col gap-2 p-0">
          <div class="flex flex-col gap-0.5 border-b px-3 pt-2.5 pb-2 text-xs">
            <span class="font-medium text-foreground">{{ label }}</span>
            <span class="selectable truncate text-muted-foreground" v-tooltip="cwd ?? undefined">{{ cwd }}</span>
            <span v-if="mainWorktree" class="truncate text-muted-foreground" v-tooltip="mainWorktree">Worktree von {{ mainWorktree }}</span>
            <span class="text-muted-foreground">{{ hint }}</span>
          </div>
          <p v-if="loading && !list" class="flex items-center gap-2 px-3 pb-2.5 text-xs text-muted-foreground"><Spinner /> Branches werden gelesen …</p>
          <p v-else-if="failed" class="px-3 pb-2.5 text-xs text-destructive">{{ failed }}</p>
          <div v-else-if="list" class="flex max-h-80 flex-col overflow-y-auto pb-1.5 text-xs" role="list" aria-label="Branches">
            <template v-for="group in [{ title: 'Lokal', entries: list.local }, { title: 'Nur auf dem Remote', entries: list.remote }]" :key="group.title">
              <template v-if="group.entries.length">
                <span class="px-3 pt-1 pb-0.5 text-2xs font-medium tracking-wide text-muted-foreground uppercase">{{ group.title }}</span>
                <div
                  v-for="entry in group.entries"
                  :key="entry.name"
                  role="listitem"
                  :aria-current="entry.current ? 'true' : undefined"
                  :class="cn('flex min-w-0 items-center gap-2 px-3 py-1', entry.current && 'bg-muted/60')"
                >
                  <CheckIcon v-if="entry.current" class="size-3 shrink-0 text-success" />
                  <CloudIcon v-else-if="group.title !== 'Lokal'" class="size-3 shrink-0 text-muted-foreground" />
                  <GitBranchIcon v-else class="size-3 shrink-0 text-muted-foreground" />
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span :class="cn('selectable truncate', entry.current ? 'font-medium text-foreground' : 'text-foreground/90')" v-tooltip="entry.name">{{ entry.name }}</span>
                    <span class="truncate text-muted-foreground" v-tooltip="entry.subject">{{ entry.subject }}</span>
                  </span>
                  <span class="flex shrink-0 flex-col items-end text-muted-foreground tabular-nums">
                    <span v-if="entry.date">{{ formatAge(entry.date, now) }}</span>
                    <span v-if="track(entry)" :class="cn(entry.gone && 'text-warning')">{{ track(entry) }}</span>
                  </span>
                </div>
              </template>
            </template>
            <span v-if="list.more" class="px-3 pt-1 text-muted-foreground">Nur die neuesten 100 je Gruppe.</span>
          </div>
        </HoverCardContent>
      </HoverCard>
    </div>
  </Transition>
</template>
