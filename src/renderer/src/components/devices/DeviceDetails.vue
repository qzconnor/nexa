<script setup lang="ts">
import { ArrowDownIcon, ArrowUpIcon, GaugeIcon } from '@lucide/vue'
import { computed } from 'vue'
import {
  connectionLabel,
  DEVICE_KIND_LABELS,
  formatBitRate,
  formatByteRate,
  formatPercent,
  formatUptime,
  type DeviceKind,
} from '@shared/device-info'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { formatBytes, formatRelative } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { DeviceInfoEntry } from '@/stores/device-info'

/**
 * What a device tells about itself, in three columns: the system (what, how long up), the load
 * (processor, memory, battery) and the network (ping, traffic now, the last speed test). Empty values
 * leave their line out; a device that doesn't answer shows why.
 */
const props = defineProps<{
  kind: DeviceKind
  entry: DeviceInfoEntry | undefined
  /** Online and reachable from here: else only what came last, marked as such. */
  live: boolean
  now: number
  /** A speed test of it runs now. */
  testing: boolean
  /** It may be asked for one from here. */
  canTest: boolean
}>()
const emit = defineEmits<{ speedTest: [] }>()

const info = computed(() => props.entry?.info ?? null)
/** `uptime` and `online` were as long when the info came; they grew since. */
const since = computed(() => (props.entry ? Math.max(0, props.now - props.entry.at) : 0))

interface Meter {
  label: string
  share: number
  text: string
  detail: string | null
  warn: boolean
}

const meters = computed<Meter[]>(() => {
  const i = info.value
  if (!i) return []
  const list: Meter[] = []
  if (i.cpu) {
    const detail = [i.cpu.model, `${i.cpu.cores} ${i.cpu.cores === 1 ? 'Kern' : 'Kerne'}`].filter(Boolean).join(' · ')
    list.push({ label: 'Prozessor', share: i.cpu.load ?? 0, text: i.cpu.load === null ? '…' : formatPercent(i.cpu.load), detail, warn: (i.cpu.load ?? 0) >= 0.9 })
  }
  if (i.memory) {
    const share = i.memory.used / i.memory.total
    list.push({ label: 'Arbeitsspeicher', share, text: formatPercent(share), detail: `${formatBytes(i.memory.used)} von ${formatBytes(i.memory.total)}`, warn: share >= 0.9 })
  }
  if (i.battery) {
    const { level, charging } = i.battery
    list.push({ label: 'Akku', share: level, text: formatPercent(level), detail: charging ? 'Lädt' : 'Entlädt', warn: !charging && level < 0.2 })
  }
  return list
})

const system = computed(() => {
  const i = info.value
  const rows: { label: string; value: string }[] = [{ label: 'Gerät', value: DEVICE_KIND_LABELS[props.kind] }]
  if (i?.os) rows.push({ label: 'System', value: i.os })
  if (i?.version) rows.push({ label: 'Nexa', value: i.version })
  if (props.live && i?.online != null) rows.push({ label: 'Online seit', value: formatUptime(i.online + since.value) })
  if (props.live && i?.uptime != null) rows.push({ label: 'Läuft seit', value: formatUptime(i.uptime + since.value) })
  return rows
})

const speed = computed(() => info.value?.net.speed ?? null)
</script>

<template>
  <div class="flex flex-col gap-3">
    <p v-if="entry?.error && live" class="text-xs text-destructive">{{ entry.error }}</p>
    <p v-else-if="!info && live" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner /> Fragt das Gerät …</p>
    <p v-else-if="!live" class="text-xs text-muted-foreground">
      {{ info ? 'Nicht verbunden. Zuletzt gemeldet:' : 'Nicht verbunden. Was das Gerät über sich sagt, steht hier, sobald es online ist.' }}
    </p>

    <div v-if="info" :class="cn('grid gap-x-6 gap-y-3 text-xs sm:grid-cols-3', !live && 'opacity-60')">
      <dl class="flex flex-col gap-1.5">
        <div v-for="row in system" :key="row.label" class="flex min-w-0 justify-between gap-3">
          <dt class="shrink-0 text-muted-foreground">{{ row.label }}</dt>
          <dd class="selectable truncate text-right" v-tooltip="row.value">{{ row.value }}</dd>
        </div>
      </dl>

      <div class="flex flex-col gap-2.5">
        <div v-for="meter in meters" :key="meter.label" class="flex flex-col gap-1">
          <div class="flex justify-between gap-3">
            <span class="text-muted-foreground">{{ meter.label }}</span>
            <span :class="cn('tabular-nums', meter.warn && 'text-warning')">{{ meter.text }}</span>
          </div>
          <div class="h-1 overflow-hidden rounded-full bg-muted" role="meter" :aria-label="meter.label" :aria-valuenow="Math.round(meter.share * 100)" aria-valuemin="0" aria-valuemax="100">
            <div :class="cn('h-full rounded-full transition-[width] duration-500', meter.warn ? 'bg-warning' : 'bg-primary')" :style="{ width: `${Math.round(meter.share * 100)}%` }" />
          </div>
          <span v-if="meter.detail" class="selectable truncate text-muted-foreground" v-tooltip="meter.detail">{{ meter.detail }}</span>
        </div>
      </div>

      <dl class="flex flex-col gap-1.5">
        <div v-if="connectionLabel(info.net.type)" class="flex justify-between gap-3">
          <dt class="text-muted-foreground">Verbindung</dt>
          <dd>{{ connectionLabel(info.net.type) }}</dd>
        </div>
        <div v-if="info.net.ping !== null" class="flex justify-between gap-3">
          <dt class="text-muted-foreground">Ping zum Server</dt>
          <dd class="tabular-nums">{{ Math.round(info.net.ping) }} ms</dd>
        </div>
        <div v-if="live && (info.net.rx !== null || info.net.tx !== null)" class="flex justify-between gap-3">
          <dt class="text-muted-foreground">Gerade</dt>
          <dd class="flex items-center gap-2 tabular-nums">
            <span v-if="info.net.rx !== null" class="inline-flex items-center gap-0.5" v-tooltip="'Empfangen, das ganze Gerät'">
              <ArrowDownIcon class="size-3 text-muted-foreground" />{{ formatByteRate(info.net.rx) }}
            </span>
            <span v-if="info.net.tx !== null" class="inline-flex items-center gap-0.5" v-tooltip="'Gesendet, das ganze Gerät'">
              <ArrowUpIcon class="size-3 text-muted-foreground" />{{ formatByteRate(info.net.tx) }}
            </span>
          </dd>
        </div>
        <div class="mt-1 flex flex-col gap-1 border-t pt-2">
          <div class="flex items-center justify-between gap-3">
            <span class="text-muted-foreground">Speedtest</span>
            <Button v-if="canTest && info.speedTest" variant="ghost" size="xs" class="-mr-2" :disabled="testing" @click="emit('speedTest')">
              <Spinner v-if="testing" data-icon="inline-start" />
              <GaugeIcon v-else data-icon="inline-start" />
              {{ testing ? 'Misst …' : speed ? 'Neu messen' : 'Messen' }}
            </Button>
          </div>
          <template v-if="speed">
            <div class="flex items-center gap-3 tabular-nums">
              <span class="inline-flex items-center gap-0.5" v-tooltip="'Download'"><ArrowDownIcon class="size-3 text-muted-foreground" />{{ formatBitRate(speed.down) }}</span>
              <span class="inline-flex items-center gap-0.5" v-tooltip="'Upload'"><ArrowUpIcon class="size-3 text-muted-foreground" />{{ formatBitRate(speed.up) }}</span>
              <span class="text-muted-foreground" v-tooltip="'Latenz zum Testserver'">{{ speed.latency }} ms</span>
            </div>
            <span class="text-muted-foreground">{{ formatRelative(speed.at, now) }}</span>
          </template>
          <span v-else-if="!testing" class="text-muted-foreground">Noch nicht gemessen.</span>
        </div>
      </dl>
    </div>
  </div>
</template>
