import { PROVIDER_IDS, type ProviderId } from './chat'
import type { UsageFilter } from './usage-stats'
import { isPlainObject } from './utils'

/**
 * The usage page's views: tiles on a grid of twelve columns, a stretch of time (and one to compare
 * with), filters and whether values show as numbers or shares. Kept in `usage-dashboards.json`.
 */

export type TileType = 'kpi' | 'timeseries' | 'breakdown' | 'sources' | 'context' | 'limits' | 'forecast' | 'heatmap'

export type MetricId =
  | 'tokens'
  | 'input'
  | 'uncached'
  | 'cacheRead'
  | 'cacheWrite'
  | 'output'
  | 'runtime'
  | 'active'
  | 'wait'
  | 'prompts'
  | 'answers'
  | 'toolCalls'
  | 'chats'
  | 'contextAvg'
  | 'contextPeak'
  | 'compactions'
  | 'tokensPerMinute'
  | 'tokensPerAnswer'
  | 'tokensPerChat'
  | 'cost'

export type Dimension = 'provider' | 'account' | 'model' | 'project' | 'chat'
export type ChartKind = 'bar' | 'line' | 'area' | 'donut' | 'list'
export type Scenario = 'adaptive' | 'current' | 'usual' | 'range'

export interface TileConfig {
  id: string
  type: TileType
  /** Columns (of 12) and rows the tile takes. */
  w: number
  h: number
  title?: string
  metric?: MetricId
  split?: Dimension | 'none'
  chart?: ChartKind
  /** Categories of the sources tree switched off. */
  hidden?: string[]
  /** The chat of a context tile: its id, or none for the one opened last. */
  chat?: string
  /** The window of a forecast tile, `<account>\n<window key>`; none: the one closest to its limit. */
  window?: string
  scenarios?: Scenario[]
}

export type RangePreset = 'today' | 'yesterday' | '24h' | '7d' | '30d' | '90d' | 'week' | 'month' | 'lastMonth' | 'custom'

export interface RangeSpec {
  preset: RangePreset
  /** For `custom`: the first and last day (local midnight of each). */
  from?: number
  to?: number
}

export type CompareSpec = { mode: 'none' } | { mode: 'previous' } | { mode: 'custom'; from: number; to: number }

export interface DashboardView {
  id: string
  name: string
  tiles: TileConfig[]
  range: RangeSpec
  compare: CompareSpec
  filter: UsageFilter
  mode: 'absolute' | 'percent'
}

export interface DashboardState {
  views: DashboardView[]
  activeId: string
}

export const TILE_TYPES: readonly TileType[] = ['kpi', 'timeseries', 'breakdown', 'sources', 'context', 'limits', 'forecast', 'heatmap']
export const METRIC_IDS: readonly MetricId[] = [
  'tokens',
  'input',
  'uncached',
  'cacheRead',
  'cacheWrite',
  'output',
  'runtime',
  'active',
  'wait',
  'prompts',
  'answers',
  'toolCalls',
  'chats',
  'contextAvg',
  'contextPeak',
  'compactions',
  'tokensPerMinute',
  'tokensPerAnswer',
  'tokensPerChat',
  'cost',
]
export const DIMENSIONS: readonly Dimension[] = ['provider', 'account', 'model', 'project', 'chat']
const CHARTS: readonly ChartKind[] = ['bar', 'line', 'area', 'donut', 'list']
const SCENARIOS: readonly Scenario[] = ['adaptive', 'current', 'usual', 'range']
const PRESETS: readonly RangePreset[] = ['today', 'yesterday', '24h', '7d', '30d', '90d', 'week', 'month', 'lastMonth', 'custom']

export const GRID_COLUMNS = 12
export const MAX_ROWS = 12

let counter = 0
export function tileId(): string {
  counter = (counter + 1) % 1000
  return `t${Date.now().toString(36)}${counter.toString(36)}`
}

/** The view Nexa starts with, and the one „Zurücksetzen“ brings back. */
export function defaultView(id = 'default'): DashboardView {
  const tile = (n: number, t: Omit<TileConfig, 'id'>): TileConfig => ({ id: `d${n}`, ...t })
  return {
    id,
    name: 'Übersicht',
    range: { preset: '7d' },
    compare: { mode: 'previous' },
    filter: {},
    mode: 'absolute',
    tiles: [
      tile(1, { type: 'kpi', w: 3, h: 2, metric: 'tokens' }),
      tile(2, { type: 'kpi', w: 3, h: 2, metric: 'active' }),
      tile(3, { type: 'kpi', w: 3, h: 2, metric: 'toolCalls' }),
      tile(4, { type: 'kpi', w: 3, h: 2, metric: 'tokensPerMinute' }),
      tile(5, { type: 'limits', w: 5, h: 6 }),
      tile(6, { type: 'forecast', w: 7, h: 6, scenarios: ['adaptive', 'current', 'usual', 'range'] }),
      tile(7, { type: 'timeseries', w: 8, h: 4, metric: 'tokens', split: 'provider', chart: 'bar' }),
      tile(8, { type: 'breakdown', w: 4, h: 4, metric: 'tokens', split: 'model', chart: 'donut' }),
      tile(9, { type: 'sources', w: 6, h: 7 }),
      tile(10, { type: 'context', w: 6, h: 7 }),
      tile(11, { type: 'breakdown', w: 6, h: 4, metric: 'tokens', split: 'project', chart: 'list' }),
      tile(12, { type: 'heatmap', w: 6, h: 4, metric: 'tokens' }),
    ],
  }
}

const clampInt = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (list.includes(v as T) ? (v as T) : undefined)
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, 200) : undefined)

function tileOf(raw: unknown): TileConfig | null {
  if (!isPlainObject(raw)) return null
  const type = oneOf(TILE_TYPES, raw.type)
  if (!type) return null
  const split = raw.split === 'none' ? 'none' : oneOf(DIMENSIONS, raw.split)
  return {
    id: str(raw.id) ?? tileId(),
    type,
    w: clampInt(raw.w, 2, GRID_COLUMNS, 4),
    h: clampInt(raw.h, 2, MAX_ROWS, 3),
    ...(str(raw.title) ? { title: str(raw.title)!.slice(0, 80) } : {}),
    ...(oneOf(METRIC_IDS, raw.metric) ? { metric: raw.metric as MetricId } : {}),
    ...(split ? { split } : {}),
    ...(oneOf(CHARTS, raw.chart) ? { chart: raw.chart as ChartKind } : {}),
    ...(strings(raw.hidden)?.length ? { hidden: strings(raw.hidden) } : {}),
    ...(str(raw.chat) ? { chat: str(raw.chat) } : {}),
    ...(str(raw.window) ? { window: str(raw.window) } : {}),
    ...(Array.isArray(raw.scenarios) ? { scenarios: raw.scenarios.filter((s): s is Scenario => SCENARIOS.includes(s as Scenario)) } : {}),
  }
}

function filterOf(raw: unknown): UsageFilter {
  if (!isPlainObject(raw)) return {}
  const out: UsageFilter = {}
  const providers = strings(raw.providers)?.filter((p): p is ProviderId => PROVIDER_IDS.includes(p as ProviderId))
  if (providers?.length) out.providers = providers
  for (const key of ['accounts', 'models', 'projects', 'chats'] as const) {
    const list = strings(raw[key])
    if (list?.length) out[key] = list
  }
  return out
}

function viewOf(raw: unknown): DashboardView | null {
  if (!isPlainObject(raw) || !str(raw.id)) return null
  const range = isPlainObject(raw.range) ? raw.range : {}
  const preset = oneOf(PRESETS, range.preset) ?? '7d'
  const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  const custom = preset === 'custom' && time(range.from) !== undefined && time(range.to) !== undefined
  const compare = isPlainObject(raw.compare) ? raw.compare : {}
  return {
    id: str(raw.id)!,
    name: (str(raw.name) ?? 'Ansicht').slice(0, 60),
    tiles: Array.isArray(raw.tiles) ? raw.tiles.map(tileOf).filter((t): t is TileConfig => !!t).slice(0, 60) : [],
    range: custom ? { preset, from: time(range.from), to: time(range.to) } : { preset: preset === 'custom' ? '7d' : preset },
    compare:
      compare.mode === 'previous'
        ? { mode: 'previous' }
        : compare.mode === 'custom' && time(compare.from) !== undefined && time(compare.to) !== undefined
          ? { mode: 'custom', from: time(compare.from)!, to: time(compare.to)! }
          : { mode: 'none' },
    filter: filterOf(raw.filter),
    mode: raw.mode === 'percent' ? 'percent' : 'absolute',
  }
}

/** The views as saved, checked; without any, the default one. */
export function dashboardStateOf(raw: unknown): DashboardState {
  const views = isPlainObject(raw) && Array.isArray(raw.views) ? raw.views.map(viewOf).filter((v): v is DashboardView => !!v).slice(0, 30) : []
  if (!views.length) views.push(defaultView())
  const active = isPlainObject(raw) ? str(raw.activeId) : undefined
  return { views, activeId: views.some((v) => v.id === active) ? active! : views[0]!.id }
}
