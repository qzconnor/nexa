<script setup lang="ts">
import { TrendingDownIcon, TrendingUpIcon, MoveRightIcon, PauseIcon } from '@lucide/vue'
import { computed } from 'vue'
import type { UsageWindow } from '@shared/types'
import { formatAhead, formatReset, formatSpan } from '@/lib/format'
import { clampPercent, usageLevel, usageTextClass } from '@/lib/usage'
import { RELIABILITY_LABELS, ratePerHourText, TREND_LABELS } from '@/lib/usage-tiles'
import { cn } from '@/lib/utils'

/**
 * A limit window as the CLI reports it (its fill is measured) and where the forecast sees it go (all
 * of that marked „≈“): when the limit comes and between when, the time left, the pace, its trend, the
 * reset and how far the forecast can be trusted.
 */
const props = defineProps<{ window: UsageWindow; title: string; subtitle?: string; now: number; picked?: boolean }>()

const used = computed(() => clampPercent(props.window.usedPercent))
const level = computed(() => usageLevel(props.window.usedPercent))
// Full class names, so Tailwind finds them.
const FILL = { low: 'bg-usage-low', medium: 'bg-usage-medium', high: 'bg-usage-high' } as const
const forecast = computed(() => props.window.forecast ?? null)
const atReset = computed(() => (forecast.value ? Math.min(100, Math.max(used.value, forecast.value.atReset)) : null))
const exhausts = computed(() => (forecast.value?.exhaustsAt && forecast.value.exhaustsAt > props.now ? forecast.value.exhaustsAt : null))

const rangeText = computed(() => {
  const r = forecast.value?.range
  if (!r) return null
  if (exhausts.value && r.early) return `zwischen ${formatAhead(r.early, props.now)} und ${r.late ? formatAhead(r.late, props.now) : 'dem Reset'}`
  return `${Math.round(r.atResetLow)}–${Math.min(100, Math.round(r.atResetHigh))} % zum Reset`
})

const trendIcon = computed(() => {
  switch (forecast.value?.trend) {
    case 'rising':
      return TrendingUpIcon
    case 'falling':
      return TrendingDownIcon
    case 'idle':
      return PauseIcon
    default:
      return MoveRightIcon
  }
})

const accuracyText = computed(() => {
  const a = forecast.value?.accuracy
  if (!a) return 'Noch keine Rückschau auf frühere Prognosen.'
  return `Frühere Prognosen ${formatSpan(a.leadMs)} im Voraus lagen im Schnitt ${a.mae.toLocaleString('de', { maximumFractionDigits: 1 })} Punkte daneben (${a.samples} Proben).`
})
</script>

<template>
  <div :class="cn('flex flex-col gap-2 rounded-lg border p-3 text-sm transition-colors', picked && 'border-primary/60 bg-muted/40')">
    <div class="flex items-baseline gap-2">
      <div class="min-w-0 flex-1">
        <div class="truncate font-medium">{{ title }}</div>
        <div v-if="subtitle" class="truncate text-xs text-muted-foreground">{{ subtitle }}</div>
      </div>
      <span :class="cn('text-xl font-semibold tabular-nums', usageTextClass[level])">{{ used }} %</span>
    </div>
    <!-- The fill as reported, and lighter beyond it where the forecast expects it at the reset. -->
    <div class="relative h-2 w-full overflow-hidden rounded-full bg-muted">
      <span v-if="atReset !== null && atReset > used" class="absolute inset-y-0 left-0 rounded-full bg-muted-foreground/25" :style="{ width: `${atReset}%` }" />
      <span :class="cn('absolute inset-y-0 left-0 rounded-full', FILL[level])" :style="{ width: `${used}%` }" />
    </div>
    <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
      <template v-if="forecast">
        <dt class="text-muted-foreground">{{ exhausts ? 'Limit' : 'Zum Reset' }}</dt>
        <dd :class="cn('tabular-nums', exhausts && cn('font-medium', usageTextClass.high))">
          ≈ {{ exhausts ? formatAhead(exhausts, now) : `${atReset} %` }}
          <span v-if="rangeText" class="font-normal text-muted-foreground">· {{ rangeText }}</span>
        </dd>
        <dt class="text-muted-foreground">Restlaufzeit</dt>
        <dd class="tabular-nums">{{ exhausts ? `≈ ${formatSpan(exhausts - now)}` : 'reicht bis zum Reset' }}</dd>
        <dt class="text-muted-foreground">Tempo</dt>
        <dd class="flex items-center gap-1 tabular-nums">
          ≈ {{ ratePerHourText(forecast.ratePerHour) }}
          <component :is="trendIcon" class="size-3.5 text-muted-foreground" />
          <span class="text-muted-foreground">{{ TREND_LABELS[forecast.trend ?? 'steady'] }}</span>
          <span v-if="forecast.spike" v-tooltip="'Eine einzelne Spitze wurde gedämpft, damit sie die Prognose nicht verzerrt.'" class="text-muted-foreground">· Spitze gedämpft</span>
        </dd>
      </template>
      <template v-if="window.resetsAt">
        <dt class="text-muted-foreground">Reset</dt>
        <dd class="tabular-nums">{{ formatReset(window.resetsAt, now) }}</dd>
      </template>
      <template v-if="forecast?.reliability">
        <dt class="text-muted-foreground">Zuverlässigkeit</dt>
        <dd v-tooltip="accuracyText" class="w-fit">{{ RELIABILITY_LABELS[forecast.reliability] }}</dd>
      </template>
    </dl>
  </div>
</template>
