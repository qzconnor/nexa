import { defineStore } from 'pinia'
import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { PROVIDERS } from '@shared/providers'
import { defaultView, GRID_COLUMNS, MAX_ROWS, tileId, type CompareSpec, type DashboardState, type DashboardView, type Dimension, type RangeSpec, type TileConfig } from '@shared/usage-dashboard'
import type { UsageFilter, UsageRecordsResult } from '@shared/usage-stats'
import { attempt } from '@/lib/errors'
import { filterRecords, type DimensionNames } from '@/lib/usage-metrics'
import { compareRange, resolveRange } from '@/lib/usage-range'
import { FILTER_KEYS } from '@/lib/usage-tiles'
import { useAccountsStore } from './accounts'
import { useProjectsStore } from './projects'
import { useProvidersStore } from './providers'
import { useSessionsStore } from './sessions'

const SAVE_DELAY_MS = 500

/**
 * The usage page: its views (tiles, stretch, filters) as the main process keeps them, and the records
 * of the turns for the stretch shown and the one compared with. Changes to a view are kept at once.
 */
export const useUsageDashboardStore = defineStore('usage-dashboard', () => {
  const api = window.api
  const accounts = useAccountsStore()
  const projects = useProjectsStore()
  const sessions = useSessionsStore()
  const providers = useProvidersStore()

  const state = ref<DashboardState | null>(null)
  const editing = ref(false)
  const now = ref(Date.now())
  const data = shallowRef<UsageRecordsResult | null>(null)
  const compareData = shallowRef<UsageRecordsResult | null>(null)
  const loading = ref(false)
  /** The limit window clicked last (`<account>\n<window key>`): forecast tiles without their own show it. */
  const pickedWindow = ref<string | null>(null)
  let request = 0

  const view = computed<DashboardView | null>(() => state.value?.views.find((v) => v.id === state.value!.activeId) ?? null)
  const range = computed(() => (view.value ? resolveRange(view.value.range, now.value) : null))
  const compare = computed(() => (view.value && range.value ? compareRange(view.value.range, range.value, view.value.compare) : null))
  /** All records of the stretch, and those the filter lets through. */
  const allRecords = computed(() => data.value?.records ?? [])
  const records = computed(() => (view.value ? filterRecords(allRecords.value, view.value.filter) : []))
  const compareRecords = computed(() => (view.value && compareData.value ? filterRecords(compareData.value.records, view.value.filter) : null))

  async function load(): Promise<void> {
    if (state.value) return
    state.value = await api.usage.views()
  }

  /** Reads the records anew (the page asks now and then, and on „Aktualisieren“). */
  async function refresh(): Promise<void> {
    if (!view.value) return
    now.value = Date.now()
    const main = range.value!
    const other = compare.value
    const id = ++request
    loading.value = true
    await attempt(async () => {
      const [next, before] = await Promise.all([api.usage.records(main), other ? api.usage.records(other) : Promise.resolve(null)])
      if (id !== request) return
      data.value = next
      compareData.value = before
    }, 'Verbrauch ließ sich nicht laden')
    if (id === request) loading.value = false
  }

  // A new stretch, another view: the records for it.
  watch(
    () => (view.value ? JSON.stringify([view.value.id, view.value.range, view.value.compare]) : ''),
    (key, before) => {
      if (key && key !== before) void refresh()
    },
  )

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  function saveSoon(): void {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      if (state.value) void attempt(() => api.usage.saveViews(JSON.parse(JSON.stringify(toRaw(state.value))) as DashboardState), 'Ansicht ließ sich nicht speichern')
    }, SAVE_DELAY_MS)
  }

  function change(mutate: (view: DashboardView) => void): void {
    if (!view.value) return
    mutate(view.value)
    saveSoon()
  }

  // ── Views ──

  function setActive(id: string): void {
    if (!state.value || !state.value.views.some((v) => v.id === id)) return
    state.value.activeId = id
    saveSoon()
  }

  /** A new view, a copy of the one shown (or the default one). */
  function createView(name: string, blank = false): void {
    if (!state.value) return
    const from = blank || !view.value ? defaultView() : (JSON.parse(JSON.stringify(toRaw(view.value))) as DashboardView)
    const id = `v${Date.now().toString(36)}`
    state.value.views.push({ ...from, id, name, tiles: from.tiles.map((t) => ({ ...t, id: tileId() })) })
    state.value.activeId = id
    saveSoon()
  }

  function renameView(name: string): void {
    change((v) => (v.name = name.trim().slice(0, 60) || v.name))
  }

  function deleteView(): void {
    const s = state.value
    if (!s || s.views.length < 2) return
    s.views = s.views.filter((v) => v.id !== s.activeId)
    s.activeId = s.views[0]!.id
    saveSoon()
  }

  /** The view as Nexa starts it, with its name. */
  function resetView(): void {
    change((v) => {
      const fresh = defaultView(v.id)
      Object.assign(v, { ...fresh, name: v.name })
    })
  }

  function setRange(spec: RangeSpec): void {
    change((v) => (v.range = spec))
  }

  function setCompare(spec: CompareSpec): void {
    change((v) => (v.compare = spec))
  }

  function setFilter(filter: UsageFilter): void {
    change((v) => (v.filter = filter))
  }

  /** Puts a value of a dimension into the filter or takes it out; empty, the dimension filters nothing. */
  function toggleFilter(dimension: Dimension, key: string): void {
    change((v) => {
      const name = FILTER_KEYS[dimension]
      const list = (v.filter[name] as string[] | undefined) ?? []
      const next = list.includes(key) ? list.filter((k) => k !== key) : [...list, key]
      const filter = { ...v.filter } as Record<string, string[]>
      if (next.length) filter[name] = next
      else delete filter[name]
      v.filter = filter as UsageFilter
    })
  }

  function clearFilter(dimension?: Dimension): void {
    change((v) => {
      if (!dimension) v.filter = {}
      else {
        const filter = { ...v.filter }
        delete filter[FILTER_KEYS[dimension]]
        v.filter = filter
      }
    })
  }

  function setMode(mode: DashboardView['mode']): void {
    change((v) => (v.mode = mode))
  }

  // ── Tiles ──

  function addTile(tile: Omit<TileConfig, 'id'>): void {
    change((v) => v.tiles.push({ ...tile, id: tileId() }))
  }

  function updateTile(id: string, patch: Partial<TileConfig>): void {
    change((v) => {
      const tile = v.tiles.find((t) => t.id === id)
      if (tile) Object.assign(tile, patch)
    })
  }

  function removeTile(id: string): void {
    change((v) => (v.tiles = v.tiles.filter((t) => t.id !== id)))
  }

  /** Moves a tile before another (null: to the end). */
  function moveTile(id: string, before: string | null): void {
    change((v) => {
      const tile = v.tiles.find((t) => t.id === id)
      if (!tile || id === before) return
      const rest = v.tiles.filter((t) => t.id !== id)
      const at = before ? rest.findIndex((t) => t.id === before) : -1
      rest.splice(at < 0 ? rest.length : at, 0, tile)
      v.tiles = rest
    })
  }

  function resizeTile(id: string, w: number, h: number): void {
    updateTile(id, { w: Math.max(2, Math.min(GRID_COLUMNS, Math.round(w))), h: Math.max(2, Math.min(MAX_ROWS, Math.round(h))) })
  }

  // ── Names of what the records name ──

  const names: DimensionNames = (dimension, key) => {
    switch (dimension) {
      case 'provider':
        return PROVIDERS[key as keyof typeof PROVIDERS]?.short ?? key
      case 'account':
        return key ? (accounts.get(key)?.name ?? 'Entfernter Account') : 'Ohne Angabe'
      case 'model': {
        if (!key) return 'Standardmodell'
        for (const list of Object.values(providers.models)) {
          const found = list?.find((m) => m.id === key)
          if (found) return found.label
        }
        return key
      }
      case 'project':
        return projects.get(key)?.name ?? data.value?.projects[key]?.name ?? 'Entferntes Projekt'
      case 'chat':
        return sessions.all.find((m) => m.id === key)?.title ?? data.value?.chats[key]?.title ?? 'Gelöschter Chat'
    }
  }

  return {
    state,
    view,
    editing,
    range,
    compare,
    data,
    allRecords,
    records,
    compareRecords,
    loading,
    pickedWindow,
    load,
    refresh,
    setActive,
    createView,
    renameView,
    deleteView,
    resetView,
    setRange,
    setCompare,
    setFilter,
    toggleFilter,
    clearFilter,
    setMode,
    addTile,
    updateTile,
    removeTile,
    moveTile,
    resizeTile,
    names,
  }
})
