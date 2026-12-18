<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { computed, ref } from 'vue'
import type { Scenario } from '@shared/usage-dashboard'
import type { ForecastCurves } from '@shared/usage-forecast'
import type { UsageReading } from '@shared/usage-history'
import { formatAhead } from '@/lib/format'

/**
 * A limit window from its start to its reset: the readings so far as a solid line, from now on the
 * forecast's scenarios dashed (adaptive, the current pace unchanged, the usual pace of these hours)
 * and the range 80 % of outcomes fall into as a band. Hovering shows the values at that time.
 */
const props = defineProps<{
  readings: readonly UsageReading[]
  curves: ForecastCurves | null
  start: number
  reset: number
  now: number
  scenarios: readonly Scenario[]
}>()

const PAD = { top: 10, right: 12, bottom: 20, left: 34 }
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

const root = ref<HTMLElement | null>(null)
const { width, height } = useElementSize(root)
const w = computed(() => Math.max(0, width.value - PAD.left - PAD.right))
const h = computed(() => Math.max(0, height.value - PAD.top - PAD.bottom))

const x = (t: number) => PAD.left + ((t - props.start) / Math.max(1, props.reset - props.start)) * w.value
const y = (p: number) => PAD.top + (1 - Math.max(0, Math.min(100, p)) / 100) * h.value
const path = (points: readonly (readonly [number, number])[]) => (points.length ? `M${points.map(([t, p]) => `${x(t).toFixed(1)},${y(p).toFixed(1)}`).join(' L')}` : '')

const measured = computed(() => props.readings.filter(([t]) => t >= props.start && t <= props.now).map(([t, p]) => [t, p] as const))
const measuredArea = computed(() => {
  const m = measured.value
  if (m.length < 2) return ''
  return `${path(m)} L${x(m[m.length - 1]![0]).toFixed(1)},${y(0)} L${x(m[0]![0]).toFixed(1)},${y(0)} Z`
})
const band = computed(() => {
  const c = props.curves
  if (!c || !props.scenarios.includes('range') || !c.low.length || !c.high.length) return ''
  return `${path(c.high)} L${[...c.low].reverse().map(([t, p]) => `${x(t).toFixed(1)},${y(p).toFixed(1)}`).join(' L')} Z`
})

const lines = computed(() => {
  const c = props.curves
  if (!c) return []
  const out: { key: Scenario; d: string; color: string; dash: string; width: number }[] = []
  if (props.scenarios.includes('usual') && c.usual) out.push({ key: 'usual', d: path(c.usual), color: 'var(--chart-3)', dash: '1 4', width: 2 })
  if (props.scenarios.includes('current')) out.push({ key: 'current', d: path(c.current), color: 'var(--muted-foreground)', dash: '4 4', width: 1.5 })
  if (props.scenarios.includes('adaptive')) out.push({ key: 'adaptive', d: path(c.adaptive), color: 'var(--primary)', dash: '6 4', width: 2 })
  return out
})

/** Where the adaptive curve reaches the limit, if before the reset. */
const exhaust = computed(() => {
  const curve = props.curves?.adaptive
  const last = curve?.[curve.length - 1]
  return props.scenarios.includes('adaptive') && last && last[1] >= 100 && last[0] < props.reset ? last : null
})

const ticks = computed(() => {
  const span = props.reset - props.start
  const step = span <= 12 * HOUR_MS ? HOUR_MS : DAY_MS
  const out: { t: number; label: string }[] = []
  const first = new Date(props.start)
  if (step === HOUR_MS) first.setMinutes(0, 0, 0)
  else first.setHours(0, 0, 0, 0)
  const every = Math.max(1, Math.ceil(span / step / Math.max(2, w.value / 56)))
  let i = 0
  for (let t = first.getTime() + step; t < props.reset; t += step, i++) {
    if (i % every) continue
    // Days stand under their middle, hours at their beginning.
    const at = step === DAY_MS ? t + step / 2 : t
    // Not into the label of the reset.
    if (at >= props.reset || x(props.reset) - x(at) < 40) continue
    const d = new Date(t)
    out.push({ t: at, label: step === HOUR_MS ? `${String(d.getHours()).padStart(2, '0')}:00` : d.toLocaleDateString('de', { weekday: 'short' }) })
  }
  return out
})

// ── Hover ──

const clock = new Intl.DateTimeFormat('de', { hour: '2-digit', minute: '2-digit' })
const weekdayClock = new Intl.DateTimeFormat('de', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
/** A time in the window: with its weekday in windows longer than a day, past ones too. */
const when = (t: number) => (props.reset - props.start > DAY_MS ? weekdayClock : clock).format(t)

const hover = ref<number | null>(null)
function onMove(event: PointerEvent): void {
  const rect = root.value?.getBoundingClientRect()
  if (!rect || w.value <= 0) return
  const px = event.clientX - rect.left - PAD.left
  hover.value = props.start + (Math.max(0, Math.min(w.value, px)) / w.value) * (props.reset - props.start)
}

function at(curve: readonly (readonly [number, number])[] | null | undefined, t: number): number | null {
  if (!curve?.length || t < curve[0]![0]) return null
  for (let i = 1; i < curve.length; i++) {
    const [t1, p1] = curve[i]!
    if (t <= t1) {
      const [t0, p0] = curve[i - 1]!
      return t1 === t0 ? p1 : p0 + ((p1 - p0) * (t - t0)) / (t1 - t0)
    }
  }
  // Past a curve's end: it stopped at the limit.
  return curve[curve.length - 1]![1] >= 100 ? 100 : null
}

const tip = computed(() => {
  const t = hover.value
  if (t === null) return null
  const c = props.curves
  const rows: { label: string; value: string; color: string }[] = []
  const pct = (p: number | null) => (p === null ? null : `${Math.round(p)} %`)
  const push = (label: string, value: string | null, color: string) => value !== null && rows.push({ label, value, color })
  if (t <= props.now) push('Gemessen', pct(at(measured.value, t)), 'var(--chart-1)')
  else if (c) {
    if (props.scenarios.includes('adaptive')) push('Adaptiv', pct(at(c.adaptive, t)), 'var(--primary)')
    if (props.scenarios.includes('range')) {
      const low = at(c.low, t)
      const high = at(c.high, t)
      if (low !== null && high !== null) push('Bereich', `${Math.round(low)}–${Math.round(high)} %`, 'var(--muted-foreground)')
    }
    if (props.scenarios.includes('current')) push('Aktuelles Tempo', pct(at(c.current, t)), 'var(--muted-foreground)')
    if (props.scenarios.includes('usual') && c.usual) push('Übliches Tempo', pct(at(c.usual, t)), 'var(--chart-3)')
  }
  return { t, rows, left: x(t), flip: x(t) > width.value / 2 }
})
</script>

<template>
  <div ref="root" class="relative h-full min-h-0 w-full" @pointermove="onMove" @pointerleave="hover = null">
    <svg v-if="w > 0 && h > 0" :width="width" :height="height" class="block overflow-visible text-[10px]" role="img" aria-label="Verlauf und Prognose des Limitfensters">
      <!-- Grid: every quarter, the limit itself stronger. -->
      <g>
        <template v-for="p in [0, 25, 50, 75]" :key="p">
          <line :x1="PAD.left" :x2="PAD.left + w" :y1="y(p)" :y2="y(p)" stroke="var(--border)" stroke-width="1" />
          <text :x="PAD.left - 6" :y="y(p) + 3" text-anchor="end" fill="var(--muted-foreground)">{{ p }} %</text>
        </template>
        <line :x1="PAD.left" :x2="PAD.left + w" :y1="y(100)" :y2="y(100)" stroke="var(--color-usage-high)" stroke-width="1" stroke-dasharray="3 3" />
        <text :x="PAD.left - 6" :y="y(100) + 3" text-anchor="end" fill="var(--color-usage-high)">100 %</text>
        <text v-for="tick in ticks" :key="tick.t" :x="x(tick.t)" :y="PAD.top + h + 14" text-anchor="middle" fill="var(--muted-foreground)">{{ tick.label }}</text>
      </g>
      <path v-if="band" :d="band" fill="var(--muted-foreground)" opacity="0.14" />
      <path v-if="measuredArea" :d="measuredArea" fill="var(--chart-1)" opacity="0.12" />
      <path :d="path(measured)" fill="none" stroke="var(--chart-1)" stroke-width="2" stroke-linejoin="round" />
      <path v-for="l in lines" :key="l.key" :d="l.d" fill="none" :stroke="l.color" :stroke-width="l.width" :stroke-dasharray="l.dash" stroke-linecap="round" />
      <!-- Now and the reset. -->
      <line :x1="x(now)" :x2="x(now)" :y1="PAD.top" :y2="PAD.top + h" stroke="var(--foreground)" stroke-width="1" opacity="0.5" />
      <text :x="x(now)" :y="PAD.top - 2" text-anchor="middle" fill="var(--foreground)" opacity="0.7">jetzt</text>
      <line :x1="x(reset)" :x2="x(reset)" :y1="PAD.top" :y2="PAD.top + h" stroke="var(--muted-foreground)" stroke-width="1" stroke-dasharray="2 3" />
      <text :x="x(reset)" :y="PAD.top + h + 14" text-anchor="end" fill="var(--muted-foreground)">Reset</text>
      <g v-if="exhaust">
        <circle :cx="x(exhaust[0])" :cy="y(100)" r="4" fill="var(--color-usage-high)" stroke="var(--card)" stroke-width="1.5" />
        <text :x="x(exhaust[0])" :y="y(100) + 14" :text-anchor="x(exhaust[0]) > PAD.left + w - 60 ? 'end' : 'middle'" fill="var(--color-usage-high)" font-weight="600">
          ≈ {{ formatAhead(exhaust[0], now) }}
        </text>
      </g>
      <line v-if="tip" :x1="tip.left" :x2="tip.left" :y1="PAD.top" :y2="PAD.top + h" stroke="var(--foreground)" stroke-width="1" opacity="0.25" />
    </svg>
    <div
      v-if="tip && tip.rows.length"
      class="pointer-events-none absolute top-2 z-10 min-w-36 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
      :style="tip.flip ? { right: `${width - tip.left + 8}px` } : { left: `${tip.left + 8}px` }"
    >
      <div class="mb-1 font-medium">{{ when(tip.t) }}</div>
      <div v-for="r in tip.rows" :key="r.label" class="flex items-center gap-2">
        <span class="size-2 rounded-sm" :style="{ background: r.color }" />
        <span class="text-muted-foreground">{{ r.label }}</span>
        <span class="ml-auto font-medium tabular-nums">{{ r.value }}</span>
      </div>
    </div>
  </div>
</template>
