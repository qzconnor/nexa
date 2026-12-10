<script setup lang="ts">
import { ChevronRightIcon, EllipsisIcon, PencilIcon, ShieldQuestionIcon, Trash2Icon, UnplugIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import { DEVICE_KIND_LABELS, formatUptime } from '@shared/device-info'
import { isRemoteLevel, REMOTE_LEVEL_LABELS, REMOTE_LEVELS, type RemoteLevel } from '@shared/remote'
import type { RemoteController } from '@shared/remote-ipc'
import { hasChats, type LinkedDevice } from '@shared/server-link'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { attempt } from '@/lib/errors'
import { formatClock, formatRelative } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useDeviceInfoStore } from '@/stores/device-info'
import { useUiStore } from '@/stores/ui'
import DeviceChips from './DeviceChips.vue'
import DeviceDetails from './DeviceDetails.vue'
import DeviceIcon from './DeviceIcon.vue'

/**
 * A device of the namespace in Einstellungen › Geräte: what it is and how it is doing in a line, what it
 * may do here by Remote Control beside it, and unfolded all it tells about itself, whether it shows in
 * the sidebar and whether it has this device's chats open right now.
 */
const props = defineProps<{
  device: LinkedDevice
  /** This device is connected to the server: renaming and removing go. */
  linkOnline: boolean
  /** Remote Control is on here: the other devices get a level. */
  remoteEnabled: boolean
  /** It has this device's chats open now. */
  controller: RemoteController | undefined
  /** Why it isn't trusted, if it isn't (`issueOf` of the page). */
  issue: { short: string; long: string } | null
  untrustedHint: string
  now: number
}>()
const emit = defineEmits<{ rename: []; remove: []; disconnect: []; level: [level: RemoteLevel] }>()

const infos = useDeviceInfoStore()
const ui = useUiStore()
const open = ref(false)

const kind = computed(() => infos.kindOf(props.device))
const entry = computed(() => infos.entries.get(props.device.id))
/** It answers now: this device always, another while both are connected. */
const live = computed(() => props.device.self || (props.linkOnline && props.device.online && props.device.trusted))
const info = computed(() => (live.value ? (entry.value?.info ?? null) : null))
const hidden = computed(() => ui.hiddenDevices.has(props.device.id))

const status = computed(() => {
  const d = props.device
  const online = info.value?.online
  // `now` ticks slower than infos come: one newer than it must not count back.
  const since = online != null && entry.value ? ` seit ${formatUptime(online + Math.max(0, props.now - entry.value.at))}` : ''
  if (d.self) return props.linkOnline ? `online${since}` : 'nicht verbunden'
  if (d.online) return `online${since}`
  if (!props.linkOnline) return null
  return d.lastSeen ? `zuletzt online ${formatRelative(d.lastSeen, props.now)}` : 'noch nie verbunden'
})

const subtitle = computed(() =>
  [DEVICE_KIND_LABELS[kind.value], status.value, hidden.value && 'in der Seitenleiste ausgeblendet'].filter(Boolean).join(' · '),
)

function setLevel(value: unknown): void {
  if (isRemoteLevel(value)) emit('level', value)
}

function speedTest(): void {
  void attempt(() => infos.speedTest(props.device.id), 'Speedtest fehlgeschlagen')
}
</script>

<template>
  <li class="flex flex-col rounded-lg border bg-background/40">
    <div class="flex items-center gap-2 py-2 pr-2 pl-3">
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        :aria-expanded="open"
        :aria-label="`${device.name}: ${open ? 'Details ausblenden' : 'Details zeigen'}`"
        @click="open = !open"
      >
        <DeviceIcon :kind="kind" :online="live && (device.self ? linkOnline : device.online)" class="size-5 text-muted-foreground" />
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex min-w-0 items-center gap-2 text-sm">
            <span class="truncate font-medium">{{ device.name }}</span>
            <Badge v-if="device.self" variant="secondary">Dieses Gerät</Badge>
            <Badge v-if="!device.trusted && !device.self" variant="outline" class="text-warning" v-tooltip="issue?.long ?? untrustedHint">
              <ShieldQuestionIcon data-icon="inline-start" />
              Nicht bestätigt
            </Badge>
            <Badge v-if="controller" variant="outline" class="text-success" v-tooltip="`Hat seit ${formatClock(controller.since)} Uhr Chats dieses Geräts offen`">
              Steuert gerade
            </Badge>
          </span>
          <span class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <span class="truncate">
              {{ subtitle }}<span v-if="issue" class="text-warning"> · {{ issue.short }}</span>
            </span>
            <DeviceChips v-if="info" :info="info" />
          </span>
        </span>
        <ChevronRightIcon :class="cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')" />
      </button>

      <Select v-if="!device.self && remoteEnabled" :model-value="device.level" @update:model-value="setLevel">
        <SelectTrigger size="sm" class="w-52 bg-background/60" :aria-label="`Was „${device.name}“ hier darf`" v-tooltip="'Was dieses Gerät hier per Fernsteuerung darf'">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="level in REMOTE_LEVELS" :key="level" :value="level">{{ REMOTE_LEVEL_LABELS[level] }}</SelectItem>
        </SelectContent>
      </Select>

      <DropdownMenu v-if="linkOnline">
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon-xs">
            <EllipsisIcon />
            <span class="sr-only">Aktionen für „{{ device.name }}“</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-48">
          <DropdownMenuItem @select="emit('rename')"><PencilIcon /> Umbenennen</DropdownMenuItem>
          <DropdownMenuItem v-if="controller" @select="emit('disconnect')"><UnplugIcon /> Trennen</DropdownMenuItem>
          <template v-if="!device.self">
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" @select="emit('remove')"><Trash2Icon /> Entfernen</DropdownMenuItem>
          </template>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>

    <div v-if="open" class="flex flex-col gap-3 border-t px-3 py-3">
      <DeviceDetails
        :kind="kind"
        :entry="entry"
        :live="live"
        :now="now"
        :testing="infos.testing.has(device.id)"
        :can-test="live && (device.self || hasChats(device))"
        @speed-test="speedTest"
      />
      <div v-if="controller" class="flex items-center gap-3 border-t pt-3 text-xs">
        <span class="min-w-0 flex-1 text-success">Hat seit {{ formatClock(controller.since) }} Uhr Chats dieses Geräts offen.</span>
        <Button variant="ghost" size="xs" v-tooltip="`„${device.name}“ darf hier nichts mehr, bis du es wieder erlaubst`" @click="emit('disconnect')">
          <UnplugIcon data-icon="inline-start" /> Trennen
        </Button>
      </div>
      <!-- Shown in this device's sidebar or not: here only, so also while not connected. A phone never is. -->
      <label v-if="!device.self && hasChats(device)" class="flex cursor-pointer items-center gap-3 border-t pt-3 text-xs">
        <span class="min-w-0 flex-1">
          In der Seitenleiste dieses Geräts zeigen
          <span class="block text-muted-foreground">Mit seinen Projekten und Chats, unter deinen eigenen.</span>
        </span>
        <Switch :model-value="!hidden" @update:model-value="(shown: boolean) => ui.setDeviceHidden(device.id, !shown)" />
      </label>
    </div>
  </li>
</template>
