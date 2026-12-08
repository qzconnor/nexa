<script setup lang="ts">
import { CopyIcon } from '@lucide/vue'
import { computed, onMounted, shallowRef } from 'vue'
import { ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from '@/components/ui/context-menu'
import { relativeTo, useProjectPath } from '@/composables/useProjectPath'
import type { ShownPath } from '@/lib/chat-menu'
import { attempt } from '@/lib/errors'
import { isWindows } from '@/lib/platform'
import { findPaths, isRelative, joinPath, parentsOf, pathKey, type FoundPath, type PathSource } from '@/lib/text-paths'
import { useAppStore } from '@/stores/app'
import { useDevice } from '@/stores/device'
import PathMenuEntry from './PathMenuEntry.vue'

/**
 * The paths in a step or a message, as part of its menu (lib/text-paths.ts): those that are there, a
 * file or a folder, each to open, to show in the Explorer and to copy; past a few the rest a level
 * down. A guess (a relative name, a path in the output) that isn't there is left out, one written out
 * in full stays, marked as gone, to copy and to open the nearest folder above it that is there (a temp
 * file deleted since). Looked for and checked when the menu opens, as its items exist only then. In a
 * chat of another device they can neither be checked nor opened from here: all of them, to copy.
 */
const props = defineProps<{ sources: readonly (string | PathSource)[] }>()

/** In the menu itself; the rest under „Weitere Pfade“, unless that would be one. */
const INLINE = 6

const { root } = useProjectPath()
const app = useAppStore()
const device = useDevice()
const paths = shallowRef<ShownPath[]>([])
const inline = computed(() => (paths.value.length > INLINE + 1 ? paths.value.slice(0, INLINE) : paths.value))
const more = computed(() => paths.value.slice(inline.value.length))

function shown(path: FoundPath, kind: ShownPath['kind'], windows: boolean, gone = false): ShownPath {
  const full = (path.absolute ?? path.text).replace(/[\\/]+$/, '')
  const cut = Math.max(full.lastIndexOf('/'), full.lastIndexOf('\\'))
  const parent = cut > 0 ? full.slice(0, cut) : ''
  const cwd = root.value
  const home = device ? null : app.info?.homeDir
  const inProject = cwd ? relativeTo(full, cwd) : full
  let where = parent
  if (cwd && parent && pathKey(parent, windows) === pathKey(cwd, windows)) where = ''
  else if (cwd && relativeTo(parent, cwd) !== parent) where = relativeTo(parent, cwd)
  else if (home && relativeTo(parent, home) !== parent) where = `~/${relativeTo(parent, home)}`
  return {
    ...path,
    kind,
    gone,
    nearest: null,
    name: full.slice(cut + 1) || full,
    where,
    relative: path.absolute && inProject !== full ? inProject : null,
  }
}

/** For the paths that are gone, the nearest folder above each that is there; asked for all at once. */
async function findNearest(gone: ShownPath[]): Promise<void> {
  const parents = gone.map((p) => parentsOf(p.absolute!))
  const unique = [...new Set(parents.flat())]
  const kinds = await window.api.app.pathKinds(unique).catch(() => null)
  if (!kinds) return
  const isDir = new Map(unique.map((p, i) => [p, kinds[i] === 'dir']))
  gone.forEach((p, i) => (p.nearest = parents[i]!.find((parent) => isDir.get(parent)) ?? null))
}

/** Folders of the chat's folder a relative path may be meant in; build output and the like are none. */
const SKIPPED_FOLDERS = /^(\..*|node_modules|dist|out|build|target|coverage|vendor)$/i
const MAX_BASES = 8

async function foldersIn(cwd: string): Promise<string[]> {
  const listing = await window.api.files.list(cwd).catch(() => null)
  return (listing?.entries ?? [])
    .filter((e) => e.dir && !e.broken && !SKIPPED_FOLDERS.test(e.name))
    .slice(0, MAX_BASES)
    .map((e) => joinPath(cwd, e.name))
}

onMounted(async () => {
  const cwd = root.value
  const windows = cwd ? /^([a-z]:[\\/]|\\\\)/i.test(cwd) : isWindows
  const context = { cwd, home: device ? null : app.info?.homeDir, windows }
  let found = findPaths(props.sources, context)
  if (!found.length) return
  if (device) {
    paths.value = found.map((p) => shown(p, null, windows))
    return
  }
  // The agent often works in a repository inside the chat's folder: its relative paths are meant from there.
  if (cwd && found.some(isRelative)) {
    const bases = await foldersIn(cwd)
    if (bases.length) found = findPaths(props.sources, { ...context, bases })
  }
  const tries = found.map((p) => [p.absolute, ...(p.alternatives ?? [])].filter((t): t is string => !!t))
  const kinds = await window.api.app.pathKinds(tries.flat()).catch(() => null)
  if (!kinds) return
  const result = new Map<string, ShownPath>()
  let at = 0
  found.forEach((path, i) => {
    const options = tries[i]!
    const start = at
    at += options.length
    const hit = options.findIndex((_, k) => kinds[start + k])
    // A guess that isn't there is dropped; a path written out in full stays, gone.
    const absolute = hit >= 0 ? options[hit]! : path.certain ? path.absolute! : null
    if (!absolute) return
    const key = pathKey(absolute, windows)
    if (!result.has(key)) result.set(key, shown({ text: path.text, absolute }, hit >= 0 ? kinds[start + hit]! : null, windows, hit < 0))
  })
  const gone = [...result.values()].filter((p) => p.gone)
  if (gone.length) await findNearest(gone)
  paths.value = [...result.values()]
})

const copyAll = () => void attempt(() => navigator.clipboard.writeText(paths.value.map((p) => p.absolute ?? p.text).join('\n')), 'Konnte nicht kopiert werden')
</script>

<template>
  <template v-if="paths.length">
    <ContextMenuSeparator />
    <ContextMenuLabel class="px-2 text-[0.7rem]">{{ paths.length === 1 ? 'Pfad' : `Pfade (${paths.length})` }}</ContextMenuLabel>
    <PathMenuEntry v-for="path in inline" :key="path.absolute ?? path.text" :path="path" />
    <ContextMenuSub v-if="more.length">
      <ContextMenuSubTrigger class="text-muted-foreground">Weitere Pfade ({{ more.length }})</ContextMenuSubTrigger>
      <ContextMenuSubContent class="max-h-80 w-72 overflow-y-auto">
        <PathMenuEntry v-for="path in more" :key="path.absolute ?? path.text" :path="path" />
      </ContextMenuSubContent>
    </ContextMenuSub>
    <ContextMenuItem v-if="paths.length > 1" @select="copyAll"><CopyIcon /> Alle Pfade kopieren</ContextMenuItem>
  </template>
</template>
