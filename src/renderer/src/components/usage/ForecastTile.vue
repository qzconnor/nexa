<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { PROVIDERS } from '@shared/providers'
import type { ForecastHorizon, UsageWindow } from '@shared/types'
import type { Scenario, TileConfig } from '@shared/usage-dashboard'
import { HORIZONS, windowLengthMs } from '@shared/usage-forecast'
import type { UsageWindowHistory } from '@shared/usage-stats'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useClock } from '@/composables/useClock'
import { useVisibleInterval } from '@/composables/useVisibleInterval'
import { formatAhead, formatReset, formatSpan } from '@/lib/format'
import { clampPercent } from '@/lib/usage'
import { RELIABILITY_LABELS, ratePerHourText, TREND_LABELS, windowId } from '@/lib/usage-tiles'
import { cn } from '@/lib/utils'
import { useAccountsStore } from '@/stores/accounts'
import { useProvidersStore } from '@/stores/providers'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'
import ForecastChart from './ForecastChart.vue'

/**
 * Where a limit window heads: its readings and the forecast's scenarios on a chart, the expected time
 * and range, the time left, the pace and its trend, the reset, how reliable it is, and how the
 * adaptive pace weighs its horizons. Without a window of its own it shows the one clicked last among
 * the limits, else the one nearest to its limit.
 */
const props = defineProps<{ tile: TileConfig }>()
const store = useUsageDashboardStore()
const providers = useProvidersStore()
const accounts = useAccountsStore()
const now = useClock(30_000)

const RELOAD_MS = 60_000
const SCENARIOS: readonly { id: Scenario; label: string; color: string; dash?: boolean; title: string }[] = [
  { id: 'adaptive', label: 'Adaptiv', color: 'var(--primary)', dash: true, title: 'Gewichtet aus den letzten 1, 5 und 15 Minuten, der letzten Stunde, 24 Stunden und dem Fenster.' },
  { id: 'current', label: 'Aktuelles Tempo', color: 'var(--muted-foreground)', dash: true, title: 'Das Tempo von jetzt, unverändert bis zum Reset.' },
  { id: 'usual', label: 'Historisches Tempo', color: 'var(--chart-3)', title: 'So viel, wie du zu diesen Stunden der Woche sonst verbrauchst.' },
  { id: 'range', label: 'Bereich', color: 'var(--muted-foreground)', title: 'Hier landen 80 % der Verläufe, wenn die Prognose so streut wie bisher.' },
]
const HORIZON_LABELS: Record<ForecastHorizon['key'], string> = { '1m': '1 Min.', '5m': '5 Min.', '15m': '15 Min.', '1h': '1 Std.', '24h': '24 Std.', window: 'Fenster' }

interface Choice {
  id: string
  accountId: string
  window: UsageWindow
  label: string
}

const choices = computed<Choice[]>(() => {
  const filter = store.view?.filter ?? {}
  const out: Choice[] = []
  for (const usage of providers.usage) {
    if (!providers.enabled.includes(usage.provider)) continue
    if (filter.providers?.length && !filter.providers.includes(usage.provider)) continue
    if (filter.accounts?.length && !filter.accounts.includes(usage.accountId)) continue
    const account = accounts.get(usage.accountId)
    if (!account) continue
    const several = accounts.ofProvider(usage.provider).length > 1
    for (const w of usage.windows) {
      if (!windowLengthMs(w) || !w.resetsAt) continue
      out.push({ id: windowId(usage.accountId, w.key), accountId: usage.accountId, window: w, label: `${PROVIDERS[usage.provider].short}${several ? ` (${account.name})` : ''} · ${w.label}` })
    }
  }
  return out
})

/** How close a window is to its limit: one that runs out first, else the fullest at its reset. */
function urgency(c: Choice): number {
  const f = c.window.forecast
  if (f?.exhaustsAt && f.exhaustsAt > now.value) return 1000 - (f.exhaustsAt - now.value) / 3_600_000
  return f?.atReset ?? c.window.usedPercent
}

const chosen = computed<Choice | null>(() => {
  const list = choices.value
  const wanted = props.tile.window ?? store.pickedWindow
  return list.find((c) => c.id === wanted) ?? [...list].sort((a, b) => urgency(b) - urgency(a))[0] ?? null
})

const history = shallowRef<UsageWindowHistory | null>(null)
const loading = ref(false)
let request = 0

async function load(): Promise<void> {
  const c = chosen.value
  if (!c) {
    history.value = null
    return
  }
  const mine = ++request
  loading.value = true
  try {
    const next = await window.api.usage.window(c.accountId, c.window.key)
    if (mine === request) history.value = next
  } catch {
    if (mine === request) history.value = null
  } finally {
    if (mine === request) loading.value = false
  }
}

watch(() => chosen.value?.id, () => {
  history.value = null
  void load()
}, { immediate: true })
// A new reading: the forecast moved.
watch(() => chosen.value?.window.forecast?.at ?? chosen.value?.window.usedPercent, (next, before) => {
  if (before !== undefined && next !== before) void load()
})
useVisibleInterval(() => void load(), RELOAD_MS)

const scenarios = computed<Scenario[]>(() => props.tile.scenarios ?? ['adaptive', 'current', 'usual', 'range'])
function toggleScenario(id: Scenario): void {
  const list = scenarios.value
  store.updateTile(props.tile.id, { scenarios: list.includes(id) ? list.filter((s) => s !== id) : [...list, id] })
}

function choose(value: unknown): void {
  store.updateTile(props.tile.id, { window: value === 'auto' || typeof value !== 'string' ? undefined : value })
}

const w = computed(() => chosen.value?.window ?? null)
const forecast = computed(() => w.value?.forecast ?? null)
const start = computed(() => {
  const length = w.value ? windowLengthMs(w.value) : null
  return history.value?.curves?.start ?? (w.value?.resetsAt && length ? w.value.resetsAt - length : now.value)
})
const reset = computed(() => history.value?.curves?.reset ?? w.value?.resetsAt ?? now.value)
const exhausts = computed(() => (forecast.value?.exhaustsAt && forecast.value.exhaustsAt > now.value ? forecast.value.exhaustsAt : null))

const stats = computed(() => {
  const f = forecast.value
  const window = w.value
  if (!window) return []
  const out: { label: string; value: string; hint?: string; warn?: boolean }[] = [{ label: 'Verbraucht', value: `${clampPercent(window.usedPercent)} %`, hint: 'Gemessen: so meldet die CLI das Fenster.' }]
  if (f) {
    out.push({ label: exhausts.value ? 'Limit erwartet' : 'Zum Reset', value: exhausts.value ? `≈ ${formatAhead(exhausts.value, now.value)}` : `≈ ${Math.min(100, Math.round(f.atReset))} %`, warn: !!exhausts.value })
    if (f.range) {
      out.push({
        label: 'Erwarteter Bereich',
        value:
          exhausts.value && f.range.early
            ? `${formatAhead(f.range.early, now.value)} – ${f.range.late ? formatAhead(f.range.late, now.value) : 'Reset'}`
            : `${Math.round(f.range.atResetLow)}–${Math.min(100, Math.round(f.range.atResetHigh))} %`,
        hint: '80 % der Verläufe landen hier.',
      })
    }
    out.push({ label: 'Restlaufzeit', value: exhausts.value ? `≈ ${formatSpan(exhausts.value - now.value)}` : 'bis zum Reset' })
    out.push({ label: 'Tempo', value: `≈ ${ratePerHourText(f.ratePerHour)}`, hint: f.spike ? 'Eine einzelne Spitze wurde gedämpft.' : undefined })
    out.push({ label: 'Trend', value: TREND_LABELS[f.trend ?? 'steady'] })
  }
  if (window.resetsAt) out.push({ label: 'Reset', value: formatReset(window.resetsAt, now.value) })
  if (f?.reliability) out.push({ label: 'Zuverlässigkeit', value: RELIABILITY_LABELS[f.reliability] })
  return out
})

const scenarioRows = computed(() => {
  const f = forecast.value
  if (!f) return []
  const row = (label: string, s: { ratePerHour: number; exhaustsAt: number | null; atReset: number }) => ({
    label,
    rate: ratePerHourText(s.ratePerHour),
    outcome: s.exhaustsAt && s.exhaustsAt > now.value ? `Limit ≈ ${formatAhead(s.exhaustsAt, now.value)}` : `≈ ${Math.min(100, Math.round(s.atReset))} % zum Reset`,
  })
  const out = [row('Adaptiv', { ratePerHour: f.ratePerHour, exhaustsAt: f.exhaustsAt, atReset: f.atReset })]
  if (f.scenarios?.current) out.push(row('Aktuelles Tempo', f.scenarios.current))
  if (f.scenarios?.usual) out.push(row('Historisches Tempo', f.scenarios.usual))
  return out
})

const horizons = computed(() => {
  const list = forecast.value?.horizons ?? []
  return HORIZONS.map((h) => {
    const found = list.find((x) => x.key === h.key)
    return { key: h.key, label: HORIZON_LABELS[h.key], rate: found?.ratePerHour ?? null, weight: found?.weight ?? 0 }
  })
})

const accuracy = computed(() => {
  const b = history.value?.backtest
  if (!b || b.mae === null || !b.samples) return 'Noch zu wenige frühere Fenster für eine Rückschau.'
  return `Rückschau: ${formatSpan(b.leadMs)} im Voraus lag die Prognose im Schnitt ${b.mae.toLocaleString('de', { maximumFractionDigits: 1 })} Punkte daneben (${b.samples} Proben); die Gewichte sind daran angepasst.`
})
const seasonal = computed(() => (history.value?.profileHours ? `Übliche Zeiten aus ${Math.round(history.value.profileHours)} Std. Messwerten gelernt.` : null))
</script>

<template>
  <div class="@container -mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1">
    <div class="flex flex-wrap items-center gap-1.5">
      <Select :model-value="tile.window ?? 'auto'" @update:model-value="choose">
        <SelectTrigger size="sm" class="h-7 max-w-full min-w-0 text-xs" aria-label="Limitfenster">
          <SelectValue>
            <span class="truncate">{{ chosen ? chosen.label : 'Kein Limitfenster' }}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="auto">Automatisch: zuletzt angeklickt oder am knappsten</SelectItem>
          <SelectSeparator />
          <SelectItem v-for="c in choices" :key="c.id" :value="c.id">{{ c.label }}</SelectItem>
        </SelectContent>
      </Select>
      <div class="ml-auto flex flex-wrap gap-1">
        <button
          v-for="s in SCENARIOS"
          :key="s.id"
          type="button"
          :aria-pressed="scenarios.includes(s.id)"
          v-tooltip="s.title"
          :class="cn('inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-xs transition-colors', scenarios.includes(s.id) ? 'bg-muted/60 hover:bg-muted' : 'border-dashed text-muted-foreground')"
          @click="toggleScenario(s.id)"
        >
          <svg v-if="s.id !== 'range'" viewBox="0 0 14 4" class="h-1 w-3.5" aria-hidden="true">
            <line x1="0" x2="14" y1="2" y2="2" :stroke="s.color" stroke-width="2.5" :stroke-dasharray="s.id === 'usual' ? '1 3' : s.dash ? '4 2' : undefined" />
          </svg>
          <span v-else class="h-2 w-3.5 rounded-sm" :style="{ background: s.color, opacity: 0.3 }" />
          {{ s.label }}
        </button>
      </div>
    </div>

    <p v-if="!chosen" class="m-auto text-sm text-muted-foreground">Noch kein Limitfenster mit Reset bekannt.</p>
    <template v-else>
      <div class="min-h-28 flex-1">
        <ForecastChart :readings="history?.readings ?? []" :curves="history?.curves ?? null" :start="start" :reset="reset" :now="now" :scenarios="scenarios" />
      </div>
      <p v-if="!forecast && !loading" class="text-xs text-muted-foreground">Für eine Prognose braucht es noch ein paar Messwerte in diesem Fenster.</p>
      <dl class="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs @md:grid-cols-4">
        <div v-for="s in stats" :key="s.label" v-tooltip="s.hint ?? ''" class="flex min-w-0 flex-col">
          <dt class="text-muted-foreground">{{ s.label }}</dt>
          <dd :class="cn('truncate font-medium tabular-nums', s.warn && 'text-usage-high')">{{ s.value }}</dd>
        </div>
      </dl>
      <details v-if="forecast" class="group text-xs">
        <summary class="cursor-pointer text-muted-foreground select-none hover:text-foreground">Szenarien, Gewichte und Prognosegüte</summary>
        <div class="mt-2 flex flex-col gap-3">
          <table class="w-full tabular-nums">
            <tbody>
              <tr v-for="r in scenarioRows" :key="r.label" class="border-b last:border-0">
                <td class="py-1 text-muted-foreground">{{ r.label }}</td>
                <td class="py-1 text-right">≈ {{ r.rate }}</td>
                <td class="py-1 text-right">{{ r.outcome }}</td>
              </tr>
            </tbody>
          </table>
          <div class="grid grid-cols-6 gap-1.5">
            <div v-for="h in horizons" :key="h.key" v-tooltip="h.rate === null ? 'Reicht vor den Beginn des Fensters: ohne Gewicht.' : `${ratePerHourText(h.rate)}, Gewicht ${Math.round(h.weight * 100)} %`" class="flex flex-col items-center gap-1">
              <div class="flex h-10 w-full items-end overflow-hidden rounded bg-muted">
                <span class="w-full rounded bg-primary/70" :style="{ height: `${Math.round(h.weight * 100)}%` }" />
              </div>
              <span class="text-muted-foreground">{{ h.label }}</span>
              <span class="tabular-nums">{{ Math.round(h.weight * 100) }} %</span>
            </div>
          </div>
          <p class="text-muted-foreground">
            {{ accuracy }}
            <template v-if="seasonal"> {{ seasonal }}</template>
            <template v-if="forecast.seasonal"> Das Tempo folgt deinen üblichen Arbeitszeiten.</template>
          </p>
        </div>
      </details>
    </template>
  </div>
</template>
