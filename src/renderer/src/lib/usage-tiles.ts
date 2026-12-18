import type { ChartKind, Dimension, TileConfig, TileType } from '@shared/usage-dashboard'
import { DIMENSION_LABELS, METRICS, compactNumber, formatMetric, formatShare, type MetricUnit } from './usage-metrics'

/** What a tile of each kind shows, for the catalog, and how a new one starts. */
export interface TileKind {
  type: TileType
  label: string
  description: string
  /** Metric, split, chart: which of them its settings offer. */
  options: readonly ('metric' | 'split' | 'chart' | 'chat' | 'window' | 'scenarios')[]
  charts?: readonly ChartKind[]
  create: Omit<TileConfig, 'id'>
}

export const TILE_KINDS: readonly TileKind[] = [
  {
    type: 'kpi',
    label: 'Kennzahl',
    description: 'Ein Wert des Zeitraums, mit der Veränderung zum Vergleichszeitraum und seinem Verlauf.',
    options: ['metric'],
    create: { type: 'kpi', w: 3, h: 2, metric: 'tokens' },
  },
  {
    type: 'timeseries',
    label: 'Verlauf',
    description: 'Eine Kennzahl über die Zeit, nach Anbieter, Account, Modell, Projekt oder Chat aufgeteilt.',
    options: ['metric', 'split', 'chart'],
    charts: ['bar', 'line', 'area'],
    create: { type: 'timeseries', w: 8, h: 4, metric: 'tokens', split: 'provider', chart: 'bar' },
  },
  {
    type: 'breakdown',
    label: 'Aufteilung',
    description: 'Eine Kennzahl nach Anbieter, Account, Modell, Projekt oder Chat; ein Klick filtert danach.',
    options: ['metric', 'split', 'chart'],
    charts: ['list', 'donut', 'bar'],
    create: { type: 'breakdown', w: 4, h: 4, metric: 'tokens', split: 'model', chart: 'list' },
  },
  {
    type: 'sources',
    label: 'Woher die Tokens kommen',
    description: 'Tokens nach Quelle: Nachrichten, Werkzeuge, Dateien, Systemanweisungen, Memories und Skills, bis zum einzelnen Aufruf.',
    options: [],
    create: { type: 'sources', w: 6, h: 7 },
  },
  {
    type: 'context',
    label: 'Kontext eines Chats',
    description: 'Was der Kontext eines Chats gerade belegt, nach Quelle, und was frei bleibt.',
    options: ['chat'],
    create: { type: 'context', w: 6, h: 7 },
  },
  {
    type: 'limits',
    label: 'Limits',
    description: 'Die Limits aller Accounts: Verbrauch, Tempo, Restlaufzeit und Reset.',
    options: [],
    create: { type: 'limits', w: 5, h: 6 },
  },
  {
    type: 'forecast',
    label: 'Limitprognose',
    description: 'Wohin ein Limitfenster läuft: erwarteter Zeitpunkt, Bereich und Szenarien, mit der Güte der bisherigen Prognosen.',
    options: ['window', 'scenarios'],
    create: { type: 'forecast', w: 7, h: 6, scenarios: ['adaptive', 'current', 'usual', 'range'] },
  },
  {
    type: 'heatmap',
    label: 'Wochenraster',
    description: 'Eine Kennzahl nach Wochentag und Stunde: wann gearbeitet wird.',
    options: ['metric'],
    create: { type: 'heatmap', w: 6, h: 4, metric: 'tokens' },
  },
]

export function tileKind(type: TileType): TileKind {
  return TILE_KINDS.find((k) => k.type === type)!
}

export const CHART_LABELS: Record<ChartKind, string> = {
  bar: 'Balken',
  line: 'Linie',
  area: 'Fläche',
  donut: 'Ring',
  list: 'Liste',
}

/** The tile's own title, or one from what it shows: „Tokens gesamt nach Anbieter“. */
export function tileTitle(tile: TileConfig): string {
  if (tile.title) return tile.title
  const metric = tile.metric ? METRICS[tile.metric].label : 'Tokens gesamt'
  const by = (split: Dimension | 'none' | undefined) => (split && split !== 'none' ? ` nach ${DIMENSION_LABELS[split]}` : '')
  switch (tile.type) {
    case 'kpi':
      return metric
    case 'timeseries':
      return `${metric}${by(tile.split)}`
    case 'breakdown':
      return `${metric}${by(tile.split ?? 'model')}`
    case 'heatmap':
      return `${metric} nach Wochentag und Stunde`
    default:
      return tileKind(tile.type).label
  }
}

/** Values on an axis, shorter than in the text: „1,5 Std.“, „12 k“. */
export function axisFormat(unit: MetricUnit, percent: boolean): (value: number) => string {
  if (percent) return (v) => formatShare(v)
  switch (unit) {
    case 'duration':
      return (v) => {
        const minutes = v / 60_000
        if (minutes < 1) return `${Math.round(v / 1000)} s`
        if (minutes < 90) return `${Math.round(minutes)} Min.`
        return `${(minutes / 60).toLocaleString('de', { maximumFractionDigits: 1 })} Std.`
      }
    case 'tokens':
    case 'count':
      return (v) => compactNumber(Math.round(v))
    default:
      return (v) => formatMetric(unit, v)
  }
}

/** The filter's list for a dimension. */
export const FILTER_KEYS = {
  provider: 'providers',
  account: 'accounts',
  model: 'models',
  project: 'projects',
  chat: 'chats',
} as const satisfies Record<Dimension, string>

const CATEGORY_COLORS: Record<string, string> = {
  messages: 'var(--chart-1)',
  tools: 'var(--chart-2)',
  files: 'var(--chart-3)',
  system: 'var(--chart-4)',
  memories: 'var(--chart-5)',
  skills: 'var(--muted-foreground)',
}

/** The colour of a category of sources, the same in the tree, the chips and the context's bar. */
export function categoryColor(id: string): string {
  return CATEGORY_COLORS[id] ?? 'var(--muted-foreground)'
}

/** A limit window across accounts: `<account>\n<window key>`. */
export function windowId(accountId: string, key: string): string {
  return `${accountId}\n${key}`
}

export const TREND_LABELS = {
  rising: 'steigend',
  steady: 'gleichmäßig',
  falling: 'fallend',
  idle: 'ruht',
} as const

export const RELIABILITY_LABELS = {
  high: 'hoch',
  medium: 'mittel',
  low: 'gering',
} as const

/** Percentage points per hour: „2,1 %/Std.“. */
export function ratePerHourText(rate: number): string {
  return `${(Math.round(rate * 10) / 10).toLocaleString('de')} %/Std.`
}
