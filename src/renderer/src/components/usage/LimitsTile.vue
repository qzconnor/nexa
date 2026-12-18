<script setup lang="ts">
import { computed } from 'vue'
import { PROVIDERS } from '@shared/providers'
import { useClock } from '@/composables/useClock'
import { formatRelative } from '@/lib/format'
import { windowId } from '@/lib/usage-tiles'
import { useAccountsStore } from '@/stores/accounts'
import { useProvidersStore } from '@/stores/providers'
import { useUsageDashboardStore } from '@/stores/usage-dashboard'
import LimitCard from './LimitCard.vue'

/**
 * The limits of every account the view's filter lets through, the fullest first. A click shows the
 * window in the forecast tiles that follow the choice.
 */
const store = useUsageDashboardStore()
const providers = useProvidersStore()
const accounts = useAccountsStore()
const now = useClock(30_000)

const cards = computed(() => {
  const filter = store.view?.filter ?? {}
  const out: { id: string; window: (typeof providers.usage)[number]['windows'][number]; title: string; subtitle: string }[] = []
  for (const usage of providers.usage) {
    if (!providers.enabled.includes(usage.provider)) continue
    if (filter.providers?.length && !filter.providers.includes(usage.provider)) continue
    if (filter.accounts?.length && !filter.accounts.includes(usage.accountId)) continue
    const account = accounts.get(usage.accountId)
    if (!account) continue
    const several = accounts.ofProvider(usage.provider).length > 1
    for (const w of usage.windows) {
      out.push({
        id: windowId(usage.accountId, w.key),
        window: w,
        title: `${PROVIDERS[usage.provider].short} · ${w.label}`,
        subtitle: [several ? account.name : '', `Stand ${formatRelative(usage.updatedAt, now.value)}`].filter(Boolean).join(' · '),
      })
    }
  }
  return out.sort((a, b) => b.window.usedPercent - a.window.usedPercent)
})
</script>

<template>
  <div class="@container -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
    <div v-if="cards.length" class="grid gap-2 @lg:grid-cols-2">
      <button v-for="c in cards" :key="c.id" type="button" class="text-left" v-tooltip="'In der Limitprognose zeigen'" @click="store.pickedWindow = c.id">
        <LimitCard :window="c.window" :title="c.title" :subtitle="c.subtitle" :now="now" :picked="store.pickedWindow === c.id" />
      </button>
    </div>
    <p v-else class="py-8 text-center text-sm text-muted-foreground">Noch keine Angaben zu den Limits.</p>
  </div>
</template>
