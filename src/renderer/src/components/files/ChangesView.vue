<script lang="ts">
import type { FileDiff, ReviewBase } from '@shared/files'
import type { DiffLine, DiffMode, ParsedDiff } from '@/lib/file-diff'
import type { ReviewMode } from '@/lib/review-base'

interface Entry {
  diff: FileDiff | null
  error: string | null
  mode: DiffMode | null
  parsed: ParsedDiff
  hash: string | null
  columns: number
  digits: number
  /**
   * The diff of the whole file, so its changes are highlighted in their file (a line in a Vue file's
   * script is TypeScript). It comes after them, once the file is in sight, so they show at once and
   * the files not looked at cost no second call of git.
   */
  whole: readonly DiffLine[] | null
  /** `whole` is still to be read. */
  wantsWhole: boolean
  /** The highlighted lines, and how many languages were loaded when they were made. */
  html: (string | null)[] | null
  htmlFor: number
  /** Where its lines start wrapped (`wrapOffsets`), and at how many columns they were counted. */
  offsets: Uint32Array | null
  wrapWidth: number
}

/**
 * What a review keeps while its tab is hidden (it is drawn only while shown), by folder: the diffs,
 * so they are there at once, the files folded or unfolded by hand, and where it was scrolled to.
 */
interface Kept {
  entries: Map<string, Entry>
  flipped: string[]
  top: number
  left: number
  /** Which changes it showed (the diffs are those), and since when the branch's. */
  mode: ReviewMode
  review: ReviewBase | null
}
const kept = new Map<string, Kept>()
/** Folders kept, the least recently left dropped first. */
const MAX_KEPT = 4
</script>

<script setup lang="ts">
import {
  ArrowDownIcon,
  ChevronDownIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  FileDiffIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  WrapTextIcon,
} from '@lucide/vue'
import { useElementSize } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowReactive, watch } from 'vue'
import { MAX_DIFF_GROUP } from '@shared/files-ipc'
import SegmentedControl from '@/components/common/SegmentedControl.vue'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useDiffStyle } from '@/composables/useDiffStyle'
import { useFileTreeModel } from '@/composables/useFileTreeModel'
import { useLineComments } from '@/composables/useLineComments'
import { useOpenFile } from '@/composables/useOpenFile'
import { errorMessage } from '@/lib/errors'
import {
  DIFF_TAB_SIZE,
  diffColumns,
  diffHash,
  diffLines,
  diffMode,
  lineAtRow,
  numberDigits,
  parsePatch,
  unchangedNote,
  wrapOffsets,
  type SeenState,
} from '@/lib/file-diff'
import { absolutePath, baseName, changedFiles, folderName, gitDecorations, parentPath, treeOrder, untrackedFolders } from '@/lib/file-tree'
import { formatDateTime, formatRelative } from '@/lib/format'
import { commitsLabel, reviewLabel, reviewStatus } from '@/lib/review-base'
import { spanOfComment, type ReviewComment } from '@/lib/review-comments'
import { hasLanguage, highlightDiff, languageOf, loadLanguage } from '@/lib/syntax'
import { useDevice, useDeviceApi } from '@/stores/device'
import { useFileTreeStore } from '@/stores/file-tree'
import ChangesFileHeader from './ChangesFileHeader.vue'
import DiffLineRow from './DiffLineRow.vue'
import ImageDiff from './ImageDiff.vue'
import ReviewBar from './ReviewBar.vue'
import ReviewComposer from './ReviewComposer.vue'
import ViewCloseButton from './ViewCloseButton.vue'

/**
 * All changes of a folder since the last commit, file below file, to review them in one go like a
 * pull request: each file with its head (which stays at the top while its lines pass), its lines drawn
 * like those of a single file's changes. A file marked as seen folds, so the next one follows; one that
 * changes after is to be looked at again. It follows the folder live, as Claude goes on working.
 * Lines picked at their numbers get comments for Claude (`useLineComments`). On a branch it shows all
 * changes since the branch started too, committed or not, with its commits and where to open its pull
 * request; by itself when nothing is uncommitted but the branch has commits (Claude committed them).
 */
const props = defineProps<{
  root: string
  /** Shows the button that closes it, back to the chat. */
  closable?: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const fileTree = useFileTreeStore()
const openPath = useOpenFile()
/** The folder is on the device of the chat (`useDevice`): its calls go there, and a file opens only here. */
const device = useDevice()
const api = useDeviceApi()
const { colors, fontSize, rowHeight, font } = useDiffStyle()
// The tree of the folder: git's state, the list of its files, and its folders watched.
const model = useFileTreeModel(() => props.root)
const rootName = computed(() => folderName(props.root))
const git = computed(() => model.value.git)

// ── Since the branch started ──

const restored = kept.get(props.root)
kept.delete(props.root)
/** Where the work of the folder's branch started, with its commits; null without (see `reviewBase`). */
const review = ref<ReviewBase | null>(restored?.review ?? null)
const reviewLoaded = ref(!!restored)
const mode = ref<ReviewMode>(restored?.mode ?? 'head')
/** It picks its mode itself once: with nothing uncommitted but commits on the branch, those. */
let picked = !!restored
const baseMode = computed(() => mode.value === 'base' && review.value !== null)
/** The commit the diffs compare with; null: the last one (HEAD). */
const diffBase = computed(() => (baseMode.value ? review.value!.mergeBase : null))
/** git's state of the folder as the review shows it: the uncommitted changes, or those since the branch started. */
const shown = computed(() => (baseMode.value ? reviewStatus(git.value, review.value!) : git.value))
const decorations = computed(() => gitDecorations(shown.value))
const modes = computed(() => [
  { value: 'head' as const, label: 'Nicht committet' },
  { value: 'base' as const, label: review.value ? reviewLabel(review.value) : 'Seit Abzweig' },
])
const showCommits = ref(false)

let reviewAsk = 0
async function loadReview(): Promise<void> {
  const root = props.root
  const ask = ++reviewAsk
  const next = await api.files.reviewBase(root).catch(() => null)
  if (ask !== reviewAsk || root !== props.root) return
  review.value = next
  reviewLoaded.value = true
}
watch(
  () => props.root,
  (_root, before) => {
    if (before !== undefined) {
      review.value = null
      reviewLoaded.value = false
      mode.value = 'head'
      picked = false
      showCommits.value = false
    }
    void loadReview()
  },
  { immediate: true },
)
watch(
  () => reviewLoaded.value && git.value !== null,
  (ready) => {
    if (!ready || picked) return
    picked = true
    if (review.value?.commits.length && Object.keys(git.value!.files).length === 0) mode.value = 'base'
  },
  { immediate: true },
)

function openPullRequest() {
  const url = review.value?.pullRequestUrl
  if (url) void window.api.app.openExternal(url)
}
/** Whether git was asked once: until then no repository may just mean not known yet. */
const checked = ref(false)
watch(
  () => props.root,
  (root) => {
    checked.value = false
    void api.files
      .status(root)
      .catch(() => null)
      .finally(() => {
        if (root === props.root) checked.value = true
      })
  },
  { immediate: true },
)

// ── The changed files ──

/** Files in folders that are new as a whole come from the list of all files. */
watch(
  () => untrackedFolders(git.value).length > 0 && !model.value.searchLoading && (!model.value.search || model.value.searchStale),
  (load) => {
    if (load) void fileTree.loadSearch(model.value)
  },
  { immediate: true },
)
/**
 * The most files the review shows. Each one costs a call of git and a card; far more new files are
 * mostly a folder that belongs in .gitignore (node_modules, a build), not changes to review.
 */
const MAX_FILES = 500
/** All changed files in the order of the tree. */
const allPaths = computed(() => treeOrder(changedFiles(shown.value, model.value.search?.paths)))
/** Those the review shows. */
const paths = computed(() => (allPaths.value.length > MAX_FILES ? allPaths.value.slice(0, MAX_FILES) : allPaths.value))
const notShown = computed(() => allPaths.value.length - paths.value.length)
/** Folders git sees as new as a whole: with too many files, likely the cause. */
const newFolders = computed(() => untrackedFolders(git.value).slice(0, 3).join(', '))

// ── Their diffs, a few at a time, and again when they change ──

const NO_LINES: ParsedDiff = { lines: [], added: 0, removed: 0 }

const entries = shallowReactive(new Map<string, Entry>(restored?.entries))
const queue = new Set<string>()
/** Files in sight whose whole diff is to be read (`wantsWhole`), before any other file's. */
const wholeQueue = new Set<string>()
const readingWhole = new Set<string>()
/** Files a group had no answer for (`files.diffs`), or whose whole diff is to come with the changes: asked one by one. */
const alone = new Set<string>()
/** The files in view: they come before the others. */
let inSight: string[] = []
/** Of a file asked for again before its answer came, only the last answer counts. */
const asks = new Map<string, number>()
let running = 0
/** Calls at once. */
const CONCURRENCY = 4
/** The files of the first call, about what a view shows; the others wait for it, so on a slow computer they don't hold it up. */
const FIRST_GROUP = 10
/** Another device may run a Nexa that answers for single files only. */
let grouped = true
/** Drawing many files must not hold up the window longer than this at once (ms). */
const SLICE_MS = 12

/** Takes up to `count` files from `from`, those in sight first. */
function take(from: Set<string>, count: number): string[] {
  const taken = inSight.filter((path) => from.has(path)).slice(0, count)
  for (const path of taken) from.delete(path)
  for (const path of from) {
    if (taken.length >= count) break
    from.delete(path)
    taken.push(path)
  }
  return taken
}

/** The next call: whole diffs, then the changes, of files in sight before others. */
function next(): Promise<void> | null {
  if (wholeQueue.size > 0) return loadWhole(take(wholeQueue, 1)[0]!)
  const single = alone.size > 0 && (queue.size === 0 || inSight.some((path) => alone.has(path)))
  if (single) return load(take(alone, 1)[0]!)
  if (queue.size === 0) return null
  const first = grouped && entries.size === 0
  if (first && running > 0) return null
  const paths = take(queue, first ? FIRST_GROUP : grouped ? MAX_DIFF_GROUP : 1)
  return paths.length > 1 ? loadGroup(paths) : load(paths[0]!)
}

function pump(): void {
  while (running < CONCURRENCY) {
    const call = next()
    if (!call) return
    running++
    void call.finally(() => {
      running--
      pump()
    })
  }
}

/** Asks for a file: gives whether its answer is no longer wanted (another folder or base meanwhile, not shown, asked again). */
function ask(path: string): () => boolean {
  const root = props.root
  const base = diffBase.value
  const number = (asks.get(path) ?? 0) + 1
  asks.set(path, number)
  return () => root !== props.root || base !== diffBase.value || asks.get(path) !== number || !paths.value.includes(path)
}

/** Many files with one call: git starts once for all of them, which takes most of the time. */
async function loadGroup(group: string[]): Promise<void> {
  const files = group.map((path) => ({ path, gone: ask(path) }))
  const diffs = await api.files.diffs(props.root, group, diffBase.value).catch(() => {
    grouped = false
    return null
  })
  let since = performance.now()
  for (const [i, { path, gone }] of files.entries()) {
    if (performance.now() - since > SLICE_MS) {
      await new Promise((resolve) => setTimeout(resolve))
      since = performance.now()
    }
    if (gone()) continue
    const diff = diffs?.[i]
    if (!diff) alone.add(path)
    else await load(path, diff, gone)
  }
}

async function load(path: string, known?: FileDiff, gone = ask(path)): Promise<void> {
  const root = props.root
  const base = diffBase.value
  try {
    const diff = known ?? (await api.files.diff(root, path, false, base))
    if (gone()) return
    const mode = diffMode(diff, decorations.value.file(path)?.status)
    const hash = diffHash(diff)
    const before = entries.get(path)
    // Unchanged: nothing is drawn or highlighted again.
    if (before?.hash === hash && before.mode === mode) return
    // Its whole diff is to be read as well (below), which would hold up the rest of its group.
    if (known && before?.whole) return void alone.add(path)
    const parsed = diffLines(diff, mode)
    const inFile = mode === 'diff' && !!diff.patch && !diff.tooLarge && !!languageOf(path)
    // A file highlighted in its whole already waits for the new one, so its colours don't flash.
    const whole = inFile && before?.whole ? await wholeOf(root, path, base) : null
    if (gone()) return
    entries.set(path, {
      diff: Object.freeze(diff),
      error: null,
      mode,
      parsed,
      hash,
      columns: diffColumns(parsed.lines),
      digits: numberDigits(parsed.lines),
      whole,
      wantsWhole: inFile && !before?.whole,
      html: null,
      htmlFor: -1,
      offsets: null,
      wrapWidth: 0,
    })
  } catch (error) {
    if (gone()) return
    const message = errorMessage(error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    entries.set(path, { diff: null, error: message, mode: null, parsed: NO_LINES, hash: null, columns: 0, digits: 1, whole: null, wantsWhole: false, html: null, htmlFor: -1, offsets: null, wrapWidth: 0 })
  }
}

/** Highlighted hunk by hunk until now, a file in sight is highlighted again in its whole. */
async function loadWhole(path: string): Promise<void> {
  const root = props.root
  const base = diffBase.value
  const hash = entries.get(path)?.hash
  if (!hash) return
  readingWhole.add(path)
  const whole = await wholeOf(root, path, base)
  readingWhole.delete(path)
  const entry = entries.get(path)
  if (root !== props.root || base !== diffBase.value || !entry?.wantsWhole) return
  // Changed meanwhile: its new entry asks itself (the watcher on what is in sight).
  if (entry.hash !== hash) return void entries.set(path, { ...entry })
  entries.set(path, { ...entry, whole, wantsWhole: false, ...(whole && { html: null, htmlFor: -1 }) })
}

/** The diff of the whole file for its highlighting; null without (the changes are highlighted hunk by hunk). */
async function wholeOf(root: string, path: string, base: string | null): Promise<readonly DiffLine[] | null> {
  try {
    const all = await api.files.diff(root, path, true, base)
    return all.patch && !all.tooLarge ? Object.freeze(parsePatch(all.patch).lines) : null
  } catch {
    return null
  }
}

watch(
  () => [props.root, diffBase.value, paths.value.join('\n')] as const,
  ([root, base], before) => {
    if (before && (root !== before[0] || base !== before[1])) {
      entries.clear()
      queue.clear()
      alone.clear()
      wholeQueue.clear()
      readingWhole.clear()
    }
    // Other changes: from the top, none folded by hand.
    if (before && root === before[0] && base !== before[1]) {
      flipped.clear()
      if (scroller.value) scroller.value.scrollTop = 0
    }
    const now = new Set(paths.value)
    for (const path of entries.keys()) if (!now.has(path)) entries.delete(path)
    for (const from of [queue, alone]) for (const path of from) if (!now.has(path)) from.delete(path)
    for (const path of paths.value) if (!entries.has(path)) queue.add(path)
    pump()
  },
  { immediate: true },
)
// Kept while hidden: asked again, as files may have changed meanwhile.
if (restored) {
  for (const path of entries.keys()) queue.add(path)
  pump()
}

// The folders of the files are watched (on Linux only open folders are); a change there, or of the repository, asks again.
const pins = new Map<string, () => void>()
watch(
  () => [props.root, [...new Set(paths.value.map(parentPath))].join('\n')] as const,
  ([root, list], before) => {
    if (before && root !== before[0]) {
      for (const unpin of pins.values()) unpin()
      pins.clear()
    }
    const dirs = new Set(list ? list.split('\n') : [])
    for (const [dir, unpin] of pins) {
      if (dirs.has(dir)) continue
      unpin()
      pins.delete(dir)
    }
    for (const dir of dirs) if (!pins.has(dir)) pins.set(dir, fileTree.pinDir(root, dir))
  },
  { immediate: true },
)

const stale = new Set<string>()
/** The repository changed (a commit, a checkout, a push): where the branch started is asked again. */
let reviewStale = false
let reloadTimer: ReturnType<typeof setTimeout> | null = null
const offChanged = api.files.onChanged((root, dirs, _git, repo) => {
  if (root !== props.root) return
  if (repo) reviewStale = true
  for (const path of paths.value) if (repo || dirs.includes(parentPath(path))) stale.add(path)
  if ((stale.size === 0 && !reviewStale) || reloadTimer) return
  reloadTimer = setTimeout(() => {
    reloadTimer = null
    if (reviewStale) {
      reviewStale = false
      void loadReview()
    }
    for (const path of stale) queue.add(path)
    stale.clear()
    pump()
  }, 150)
})
onBeforeUnmount(() => {
  offChanged()
  if (reloadTimer) clearTimeout(reloadTimer)
  for (const unpin of pins.values()) unpin()
  queue.clear()
  alone.clear()
  wholeQueue.clear()
})

// ── Highlighting ──

/** Counts the languages loaded since, so a file is highlighted again once its language is there. */
const loadedLanguages = ref(0)
const asked = new Set<string>()
watch(
  () => [...new Set(paths.value.map(languageOf))].join(','),
  () => {
    for (const lang of new Set(paths.value.map(languageOf))) {
      if (!lang || hasLanguage(lang) || asked.has(lang)) continue
      asked.add(lang)
      void loadLanguage(lang).then((ok) => {
        if (ok) loadedLanguages.value++
      })
    }
  },
  { immediate: true },
)

/** A file's lines as highlighted HTML, made once it is in view and kept. */
function htmlOf(path: string, entry: Entry): (string | null)[] | null {
  const loaded = loadedLanguages.value
  if (entry.htmlFor !== loaded) {
    const lang = languageOf(path)
    entry.html = lang ? highlightDiff(entry.parsed.lines, lang, entry.mode === 'diff' ? entry.whole : null) : null
    entry.htmlFor = loaded
  }
  return entry.html
}

// ── Seen, and folded ──

/** Seen marks are kept apart for the changes since the branch started, and start anew when it moves. */
const seenRoot = computed(() => (diffBase.value ? `${props.root}\u0000${diffBase.value}` : props.root))

function seenState(path: string): SeenState {
  const mark = fileTree.seenOf(seenRoot.value, path)
  if (!mark) return 'no'
  const hash = entries.get(path)?.hash
  return !hash || hash === mark ? 'yes' : 'changed'
}

/** Files folded or unfolded by hand, against what they are by default: folded when seen. */
const flipped = reactive(new Set<string>(restored?.flipped))
const isCollapsed = (path: string) => (seenState(path) === 'yes') !== flipped.has(path)
function setCollapsed(path: string, collapsed: boolean) {
  if (collapsed === (seenState(path) === 'yes')) flipped.delete(path)
  else flipped.add(path)
}

const seenCount = computed(() => paths.value.filter((path) => seenState(path) === 'yes').length)
const allCollapsed = computed(() => paths.value.length > 0 && paths.value.every(isCollapsed))
function toggleAll() {
  const collapse = !allCollapsed.value
  for (const path of paths.value) setCollapsed(path, collapse)
}

function toggleSeen(path: string) {
  const hash = entries.get(path)?.hash ?? null
  flipped.delete(path)
  fileTree.setSeen(seenRoot.value, path, seenState(path) === 'yes' ? null : hash)
  // Folded with its head at or above the top: the head goes to the top, the next file right below.
  void nextTick(() => {
    const block = layout.value.blocks.find((b) => b.path === path)
    const el = scroller.value
    if (block && el && block.top - RING < el.scrollTop) el.scrollTop = Math.max(0, block.top - RING)
  })
}

/** Scrolls to the next file not seen yet below the top, else the first one from the start. */
function nextUnseen() {
  const el = scroller.value
  if (!el) return
  const blocks = layout.value.blocks.filter((b) => seenState(b.path) !== 'yes')
  const next = blocks.find((b) => b.top - RING > el.scrollTop + 1) ?? blocks[0]
  if (next) el.scrollTop = Math.max(0, next.top - RING)
}

// ── Laying out the files ──

/**
 * Each file is a card (px): its head, its lines, and some space below them so the rounded corners
 * have none under them; between the cards some space, at the sides `INSET`, and `PAD` at the end and
 * above the view, so the lines end there and a head held at the top keeps its distance too.
 */
const HEAD = 34
const BOTTOM = 6
const GAP = 10
const PAD = 8
/** The cards' rings lie outside them: the top one starts this far below the view's edge (px), so its ring shows. */
const RING = 1
const INSET = 8
/** An image's card: its body's height (px), before and now side by side in it. */
const IMAGE_HEIGHT = 240

interface Block {
  path: string
  /** Its card's top, where its head is; its lines start below it. */
  top: number
  bodyTop: number
  /** Its card's bottom. */
  end: number
  entry: Entry | undefined
  collapsed: boolean
  /** Its lines, none while folded or when it has a note instead. */
  lines: readonly DiffLine[]
  note: string | null
  /** An image instead of lines. */
  image: { before: string | null; after: string | null } | null
  withSign: boolean
  gutterWidth: number
  /** Where its lines start in rows while they wrap; null while they scroll sideways. */
  offsets: Uint32Array | null
}

/** Why a file shows no lines. */
function noteOf(entry: Entry | undefined): string | null {
  if (!entry) return 'Wird geladen…'
  if (entry.error) return `Die Änderungen konnten nicht gelesen werden: ${entry.error}`
  switch (entry.mode) {
    case 'binary':
      return 'Binärdatei, keine Textansicht.'
    case 'tooLarge':
      return 'Zu groß, um sie hier zu zeigen.'
    case 'missing':
      return 'Die Datei gibt es nicht mehr.'
    case 'unchanged': {
      const note = unchangedNote(entry.diff?.patch)
      return note ? `${note}.` : diffBase.value ? 'Keine Änderungen seit dem Abzweig.' : 'Keine Änderungen mehr seit dem letzten Commit.'
    }
    default:
      return entry.parsed.lines.length === 0 ? 'Die Datei ist leer.' : null
  }
}

const scroller = ref<HTMLElement | null>(null)
const { width: viewWidth, height: viewHeight } = useElementSize(scroller)

/** Long lines wrap (the default, saved), or the view scrolls sideways. */
const wrap = computed(() => fileTree.diffWrap)
/** A character's width in the code's font (px), measured on a row of them. */
const probe = ref<HTMLElement | null>(null)
const { width: probeWidth } = useElementSize(probe)
const PROBE_CHARS = 100
const charWidth = computed(() => probeWidth.value / PROBE_CHARS)

/** Where a file's lines start wrapped in its card; counted again once the card is wider or narrower. */
function offsetsOf(entry: Entry, gutterWidth: number): Uint32Array | null {
  const ch = charWidth.value
  if (!wrap.value || ch <= 0 || viewWidth.value <= 0) return null
  // The card less the numbers and the code's gaps at both ends; a hair less, so a row never holds fewer than counted.
  const columns = Math.max(1, Math.floor((viewWidth.value - INSET * 2) / ch - gutterWidth - 2 - 0.02))
  if (!entry.offsets || entry.wrapWidth !== columns) {
    entry.offsets = wrapOffsets(entry.parsed.lines, columns)
    entry.wrapWidth = columns
  }
  return entry.offsets
}

const layout = computed(() => {
  const row = rowHeight.value
  const blocks: Block[] = []
  let top = RING
  let widest = 0
  for (const path of paths.value) {
    const entry = entries.get(path)
    const collapsed = isCollapsed(path)
    const image = !collapsed && entry?.mode === 'image' ? (entry.diff?.image ?? null) : null
    const note = collapsed || image ? null : noteOf(entry)
    const lines = collapsed || note || image || !entry ? [] : entry.parsed.lines
    const withSign = entry?.mode === 'diff' || entry?.mode === 'new'
    const gutterWidth = (entry?.digits ?? 1) + (withSign ? 2 : 0) + 2
    const bodyTop = top + HEAD
    const offsets = entry && lines.length ? offsetsOf(entry, gutterWidth) : null
    const rows = offsets ? offsets[lines.length]! : lines.length
    const end = collapsed ? bodyTop : bodyTop + (image ? IMAGE_HEIGHT : note ? row * 2 : rows * row + BOTTOM)
    if (lines.length && !offsets) widest = Math.max(widest, gutterWidth + (entry?.columns ?? 0))
    blocks.push({ path, top, bodyTop, end, entry, collapsed, lines, note, image, withSign, gutterWidth, offsets })
    top = end + GAP
  }
  return { blocks, height: top - GAP + PAD, widest }
})

// ── Drawing only what is in view ──

const scrollTop = ref(0)
/** Drawn beyond the view, so scrolling doesn't show gaps (px). */
const OVERSCAN = 400

/**
 * As in a single file's changes, the numbers cut the lines off where they pass below them; and the
 * lines end at the right side of their cards (`--clip-right`).
 */
function onScroll() {
  const el = scroller.value
  if (!el) return
  scrollTop.value = el.scrollTop
  el.style.setProperty('--scroll-left', `${el.scrollLeft}px`)
  el.style.setProperty('--clip-right', `${Math.max(0, el.scrollWidth - el.scrollLeft - el.clientWidth) + INSET}px`)
}
watch([() => layout.value.widest, viewWidth, wrap], () => void nextTick(onScroll), { flush: 'post' })

// Back where it was when its tab was left.
let restoreScroll = restored ? { top: restored.top, left: restored.left } : null
watch(
  scroller,
  (el) => {
    if (!el || !restoreScroll) return
    el.scrollTop = restoreScroll.top
    el.scrollLeft = restoreScroll.left
    restoreScroll = null
    onScroll()
  },
  { flush: 'post' },
)
onBeforeUnmount(() => {
  kept.set(props.root, {
    entries: new Map(entries),
    flipped: [...flipped],
    top: scroller.value?.scrollTop ?? 0,
    left: scroller.value?.scrollLeft ?? 0,
    mode: mode.value,
    review: review.value,
  })
  for (const root of kept.keys()) if (kept.size > MAX_KEPT) kept.delete(root)
})

const visible = computed(() => {
  const row = rowHeight.value
  const from = scrollTop.value - OVERSCAN
  const to = scrollTop.value + viewHeight.value + OVERSCAN
  const blocks: Block[] = []
  const lines: { key: string; block: Block; index: number; line: DiffLine; html: string | null; top: number; rows: number; clip: number }[] = []
  const held = stuck.value
  const heldBottom = held ? scrollTop.value + RING + HEAD + held.offset : 0
  for (const block of layout.value.blocks) {
    if (block.end < from) continue
    if (block.top > to) break
    blocks.push(block)
    if (block.lines.length === 0 || !block.entry || to < block.bodyTop) continue
    const { offsets } = block
    const firstRow = Math.max(0, Math.floor((from - block.bodyTop) / row))
    const lastRow = Math.ceil((to - block.bodyTop) / row)
    const first = offsets ? lineAtRow(offsets, firstRow) : firstRow
    const last = Math.min(block.lines.length, offsets ? lineAtRow(offsets, lastRow) + 1 : lastRow)
    const html = first < last ? htmlOf(block.path, block.entry) : null
    for (let i = first; i < last; i++) {
      const top = lineTop(block, i)
      const rows = offsets ? offsets[i + 1]! - offsets[i]! : 1
      // Below the head held at the top the lines end, so none shows beside its rounded corners.
      const clip = held?.block === block ? Math.max(0, heldBottom - top) : 0
      if (clip >= rows * row) continue
      lines.push({ key: `${block.path}\n${i}`, block, index: i, line: block.lines[i]!, html: html?.[i] ?? null, top, rows, clip })
    }
  }
  return { blocks, lines }
})

/** The card of the file whose head is held at the top starts below it there, its ring joining the head's. */
function cardClip(block: Block): string | undefined {
  const held = stuck.value
  if (held?.block !== block) return undefined
  return `inset(${scrollTop.value + RING + HEAD + held.offset - block.top}px -4px -4px -4px)`
}

/** Where a line of a file starts (px). */
function lineTop(block: Block, index: number): number {
  return block.bodyTop + (block.offsets ? block.offsets[index]! : index) * rowHeight.value
}

/** A place in the review: a line of a file (-1: its head), and how far into it (px). */
interface Anchor {
  path: string
  line: number
  offset: number
}
function anchorAt(y: number): Anchor | null {
  const block = layout.value.blocks.find((b) => b.end > y)
  if (!block) return null
  if (y < block.bodyTop || block.lines.length === 0) return { path: block.path, line: -1, offset: y - block.top }
  const row = Math.floor((y - block.bodyTop) / rowHeight.value)
  const line = block.offsets ? lineAtRow(block.offsets, row) : Math.min(block.lines.length - 1, row)
  return { path: block.path, line, offset: y - lineTop(block, line) }
}
function placeOf(anchor: Anchor): number | null {
  const block = layout.value.blocks.find((b) => b.path === anchor.path)
  if (!block) return null
  if (anchor.line < 0 || anchor.line >= block.lines.length) return block.top + anchor.offset
  return lineTop(block, anchor.line) + Math.min(anchor.offset, rowHeight.value - 1)
}

/** Wraps long lines or not; the line below the head at the top stays where it is. */
function toggleWrap() {
  const el = scroller.value
  const anchor = el ? anchorAt(el.scrollTop + HEAD) : null
  fileTree.diffWrap = !fileTree.diffWrap
  if (!el || !anchor) return
  void nextTick(() => {
    const place = placeOf(anchor)
    if (place === null) return
    el.scrollTop = Math.max(0, place - HEAD)
    onScroll()
  })
}

/** The head of the file whose lines pass the top of the view stays there, until the end of its card pushes it out. */
const stuck = computed(() => {
  // Where a head stands at the top: as far below the edge as the first card.
  const top = scrollTop.value + RING
  const block = layout.value.blocks.find((b) => !b.collapsed && b.top < top && b.end > top)
  return block ? { block, offset: Math.min(0, block.end - top - HEAD) } : null
})

// The files in sight, in their whole.
watch(
  () => visible.value.blocks,
  (blocks) => {
    inSight = blocks.map(({ path }) => path)
    wholeQueue.clear()
    for (const { path, entry, collapsed } of blocks) if (entry?.wantsWhole && !collapsed && !readingWhole.has(path)) wholeQueue.add(path)
    if (wholeQueue.size > 0) pump()
  },
  { immediate: true },
)

// ── Totals ──

const totals = computed(() => {
  let added = 0
  let removed = 0
  for (const path of paths.value) {
    const parsed = entries.get(path)?.parsed
    added += parsed?.added ?? 0
    removed += parsed?.removed ?? 0
  }
  return { added, removed }
})
const loading = computed(() => paths.value.some((path) => !entries.has(path)))
const emptyText = computed(() => {
  if (!git.value) return 'Kein Git-Repository.'
  return baseMode.value ? `Keine Änderungen seit dem Abzweig von ${review.value!.base}.` : 'Keine Änderungen seit dem letzten Commit.'
})

const absolute = (path: string) => absolutePath(props.root, path, fileTree.separatorOf(props.root))

function openFile(path: string) {
  void openPath(absolute(path))
}

// ── Comments for Claude ──

/** The cards and lines, for the line under the pointer while picking. */
const content = ref<HTMLElement | null>(null)

const comments = useLineComments({
  root: () => props.root,
  linesOf: (path) => entries.get(path)?.parsed.lines ?? null,
  placeAt: (event) => {
    const box = content.value?.getBoundingClientRect()
    const anchor = box ? anchorAt(event.clientY - box.top) : null
    return anchor && anchor.line >= 0 ? { path: anchor.path, index: anchor.line } : null
  },
})
const { draft } = comments
const draftPlace = computed(() => (draft.value ? `${baseName(draft.value.path)} · ${comments.draftLabel.value}` : ''))
const draftKey = computed(() =>
  draft.value ? `${draft.value.path}:${draft.value.id}:${draft.value.from.side}${draft.value.from.line}-${draft.value.to.side}${draft.value.to.line}` : '',
)

/** A comment chosen in the list: its file unfolds, its lines come into view, and it opens to be changed. */
function revealComment(comment: ReviewComment) {
  comments.edit(comment)
  setCollapsed(comment.path, false)
  void nextTick(() => {
    const block = layout.value.blocks.find((b) => b.path === comment.path)
    const span = block ? spanOfComment(block.lines, comment) : null
    const el = scroller.value
    if (!block || !el) return
    el.scrollTop = Math.max(0, (span ? lineTop(block, span.first) - el.clientHeight / 3 : block.top) - RING)
    onScroll()
  })
}

const iconButton =
  'flex size-[24px] shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-accent aria-pressed:text-foreground'
</script>

<template>
  <section data-slot="changes-review" :aria-label="`Alle Änderungen in ${rootName}`" class="flex min-h-0 min-w-0 flex-col" :style="colors">
    <!-- The folder, how far the review is, and its actions. -->
    <header class="flex h-[34px] shrink-0 items-center gap-1.5 border-b pr-1.5 pl-3 text-xs text-foreground">
      <FileDiffIcon class="size-[16px] shrink-0 text-muted-foreground" />
      <span class="shrink-0 font-medium">Alle Änderungen</span>
      <span class="min-w-0 truncate text-muted-foreground" v-tooltip="root">{{ rootName }}</span>
      <span v-if="paths.length" class="shrink-0 text-muted-foreground tabular-nums">
        · {{ seenCount }} von {{ paths.length }} gesehen<template v-if="shown?.truncated || notShown"> · nicht alle</template>
      </span>
      <span class="flex-1" />
      <span v-if="totals.added || totals.removed" class="shrink-0 font-mono text-[11px] tabular-nums">
        <span v-if="totals.added" class="text-success">+{{ totals.added }}</span>
        <span v-if="totals.added && totals.removed">&nbsp;</span>
        <span v-if="totals.removed" class="text-destructive">−{{ totals.removed }}</span>
      </span>
      <Spinner v-if="loading" class="size-[12px] shrink-0 text-muted-foreground" />
      <Tooltip>
        <TooltipTrigger as-child>
          <button type="button" aria-label="Lange Zeilen umbrechen" :aria-pressed="wrap" :class="iconButton" @click="toggleWrap">
            <WrapTextIcon class="size-[16px]" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ wrap ? 'Lange Zeilen nicht umbrechen' : 'Lange Zeilen umbrechen' }}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger as-child>
          <button type="button" aria-label="Nächste ungesehene Datei" :class="iconButton" :disabled="seenCount === paths.length" @click="nextUnseen">
            <ArrowDownIcon class="size-[16px]" />
          </button>
        </TooltipTrigger>
        <TooltipContent>Nächste ungesehene Datei</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger as-child>
          <button
            type="button"
            :aria-label="allCollapsed ? 'Alle aufklappen' : 'Alle zuklappen'"
            :class="iconButton"
            :disabled="paths.length === 0"
            @click="toggleAll"
          >
            <ChevronsUpDownIcon v-if="allCollapsed" class="size-[16px]" />
            <ChevronsDownUpIcon v-else class="size-[16px]" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ allCollapsed ? 'Alle aufklappen' : 'Alle zuklappen' }}</TooltipContent>
      </Tooltip>
      <ViewCloseButton v-if="closable" @close="emit('close')" />
    </header>

    <!-- On a branch: the uncommitted changes or all since it started, its commits, its pull request. -->
    <div v-if="review" class="flex h-[34px] shrink-0 items-center gap-1.5 overflow-hidden border-b px-1.5 text-xs">
      <SegmentedControl v-model="mode" :options="modes" size="sm" aria-label="Welche Änderungen" class="min-w-0 shrink" />
      <button
        v-if="baseMode"
        type="button"
        :aria-expanded="showCommits"
        class="flex h-[24px] shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        @click="showCommits = !showCommits"
      >
        <GitCommitHorizontalIcon class="size-[14px]" />
        <span class="tabular-nums">{{ commitsLabel(review.commits.length, review.commitsTruncated) }}</span>
        <ChevronDownIcon class="size-[14px] transition-transform" :class="showCommits && 'rotate-180'" />
      </button>
      <span class="flex-1" />
      <button
        v-if="review.pullRequestUrl"
        type="button"
        class="flex h-[24px] shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        v-tooltip="`Pull Request von ${review.branch} nach ${review.base} im Browser anlegen`"
        @click="openPullRequest"
      >
        <GitPullRequestIcon class="size-[14px]" />
        PR öffnen
      </button>
    </div>
    <ol
      v-if="baseMode && review && showCommits"
      aria-label="Commits seit dem Abzweig"
      class="max-h-[168px] shrink-0 overflow-y-auto border-b py-1 text-xs"
    >
      <li v-for="commit in review.commits" :key="commit.sha" class="flex h-[24px] items-center gap-2 px-3">
        <code class="shrink-0 font-mono text-[11px] text-muted-foreground" v-tooltip="commit.sha">{{ commit.short }}</code>
        <span class="min-w-0 flex-1 truncate" v-tooltip="commit.subject">{{ commit.subject }}</span>
        <span class="shrink-0 truncate text-muted-foreground" v-tooltip="formatDateTime(Date.parse(commit.date))">{{ commit.author }} · {{ formatRelative(Date.parse(commit.date)) }}</span>
      </li>
      <li v-if="review.commitsTruncated" class="flex h-[24px] items-center px-3 text-muted-foreground">
        Ältere Commits sind nicht aufgeführt.
      </li>
    </ol>

    <!-- Too many files: only the first ones, and what is probably the reason. -->
    <div v-if="notShown > 0" role="status" class="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground">
      Nur die ersten {{ MAX_FILES }} von {{ allPaths.length.toLocaleString('de-DE') }} geänderten Dateien.
      <template v-if="newFolders">Ganze Ordner sind neu ({{ newFolders }}): Gehören sie in die <code>.gitignore</code>?</template>
    </div>
    <div v-if="!git && !checked" class="flex flex-1 justify-center pt-8">
      <Spinner class="size-[16px] text-muted-foreground" />
    </div>
    <div v-else-if="paths.length === 0" class="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground">
      <FileDiffIcon class="size-[24px]" />
      <span class="font-medium text-foreground">{{ emptyText }}</span>
    </div>
    <div
      v-else
      ref="scroller"
      class="syntax relative min-h-0 flex-1 overflow-auto select-text"
      :style="{ marginTop: `${PAD - RING}px`, ...font, fontSize: `${fontSize}px`, tabSize: DIFF_TAB_SIZE }"
      @scroll.passive="onScroll"
    >
      <!-- A row of characters in the code's font, for how many fit in a card. -->
      <div aria-hidden="true" class="invisible absolute top-0 left-0 size-0 overflow-hidden">
        <span ref="probe" class="inline-block whitespace-pre">{{ '0'.repeat(PROBE_CHARS) }}</span>
      </div>
      <!-- The head of the file in view, over its lines; sticky, so it doesn't lag behind the scrolling. -->
      <div class="sticky top-0 left-0 z-30 h-0" :style="{ width: `${viewWidth}px` }">
        <div
          v-if="stuck"
          class="absolute top-0 overflow-hidden rounded-t-lg shadow-sm ring-1 ring-foreground/10"
          :style="{ left: `${INSET}px`, right: `${INSET}px`, height: `${HEAD}px`, transform: `translateY(${RING + stuck.offset}px)` }"
        >
          <ChangesFileHeader
            :path="stuck.block.path"
            :absolute="absolute(stuck.block.path)"
            :state="decorations.file(stuck.block.path)"
            :added="stuck.block.entry?.parsed.added ?? 0"
            :removed="stuck.block.entry?.parsed.removed ?? 0"
            :notice="stuck.block.entry?.parsed.eol"
            :collapsed="stuck.block.collapsed"
            :seen="seenState(stuck.block.path)"
            :openable="!device"
            @toggle="setCollapsed(stuck.block.path, !stuck.block.collapsed)"
            @seen="toggleSeen(stuck.block.path)"
            @open="openFile(stuck.block.path)"
          />
        </div>
      </div>
      <div
        ref="content"
        class="relative min-w-full"
        :style="{ height: `${layout.height}px`, width: wrap ? undefined : `calc(${layout.widest}ch + ${24 + INSET * 2}px)` }"
      >
        <!-- The cards, with their heads and notes, stay at the left edge while the lines scroll sideways. -->
        <div
          v-for="block in visible.blocks"
          :key="`card\n${block.path}`"
          class="absolute inset-x-0 top-0"
          :style="{ transform: `translateY(${block.top}px)`, height: `${block.end - block.top}px`, clipPath: cardClip(block) }"
        >
          <div class="sticky left-0 h-full" :style="{ width: `${viewWidth}px`, padding: `0 ${INSET}px` }">
            <div class="h-full overflow-hidden rounded-lg ring-1 ring-foreground/10">
              <div :style="{ height: `${HEAD}px` }">
                <ChangesFileHeader
                  :path="block.path"
                  :absolute="absolute(block.path)"
                  :state="decorations.file(block.path)"
                  :added="block.entry?.parsed.added ?? 0"
                  :removed="block.entry?.parsed.removed ?? 0"
                  :notice="block.entry?.parsed.eol"
                  :collapsed="block.collapsed"
                  :seen="seenState(block.path)"
                  :openable="!device"
                  @toggle="setCollapsed(block.path, !block.collapsed)"
                  @seen="toggleSeen(block.path)"
                  @open="openFile(block.path)"
                />
              </div>
              <div v-if="block.note" class="flex items-center px-3 font-sans text-xs text-muted-foreground" :style="{ height: `${rowHeight * 2}px` }">
                <span class="truncate">{{ block.note }}</span>
              </div>
              <div v-if="block.image" :style="{ height: `${IMAGE_HEIGHT}px` }">
                <ImageDiff :before="block.image.before" :after="block.image.after" compact />
              </div>
            </div>
          </div>
        </div>
        <DiffLineRow
          v-for="view in visible.lines"
          :key="view.key"
          :line="view.line"
          :html="view.html"
          :top="view.top"
          :height="rowHeight"
          :gutter-width="view.block.gutterWidth"
          :number-width="view.block.entry?.digits ?? 1"
          :with-sign="view.block.withSign"
          :new-file="view.block.entry?.mode === 'new'"
          :inset="INSET"
          :wrap="view.block.offsets !== null"
          :rows="view.rows"
          :clip-top="view.clip"
          commentable
          :marks="comments.marksOf(view.block.path, view.index)"
          @pick="comments.pick(view.block.path, view.index, $event)"
          @edit="comments.edit"
        />
      </div>
    </div>
    <ReviewComposer
      v-if="draft"
      v-model="draft.text"
      :place="draftPlace"
      :editing="!!draft.id"
      :can-save="comments.canSave.value"
      :focus-key="draftKey"
      @save="comments.save"
      @cancel="comments.cancel"
      @remove="comments.remove"
    />
    <ReviewBar :root="root" @reveal="revealComment" />
  </section>
</template>
