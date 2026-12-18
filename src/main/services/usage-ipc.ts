import { IpcInvoke } from '@shared/ipc'
import { dashboardStateOf } from '@shared/usage-dashboard'
import type { UsageFilter, UsageWindowHistory } from '@shared/usage-stats'
import { isPlainObject } from '@shared/utils'
import { handle } from '../ipc'
import type { ProviderService } from './provider-service'
import type { SessionService } from './session-service'
import type { UsageDashboards } from './usage-dashboards'

function str(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value) throw new Error(`${what} fehlt.`)
  return value
}

/** A stretch of time from the page: two times, at most a little over a year apart. */
function rangeOf(raw: unknown): { from: number; to: number } {
  if (!isPlainObject(raw) || typeof raw.from !== 'number' || typeof raw.to !== 'number' || !(raw.to >= raw.from)) throw new Error('Der Zeitraum fehlt.')
  return { from: Math.max(raw.from, raw.to - 400 * 86_400_000), to: raw.to }
}

function stringsOf(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : undefined
}

function filterOf(raw: unknown): UsageFilter {
  if (!isPlainObject(raw)) return {}
  return {
    providers: stringsOf(raw.providers) as UsageFilter['providers'],
    accounts: stringsOf(raw.accounts),
    models: stringsOf(raw.models),
    projects: stringsOf(raw.projects),
    chats: stringsOf(raw.chats),
  }
}

/** The usage page's side of the main process: records of the turns, sources, context, limit curves, views. */
export function registerUsageIpc(sessions: SessionService, providers: ProviderService, dashboards: UsageDashboards): void {
  handle(IpcInvoke.usageRecords, (_e, query: unknown) => sessions.usageRecords(rangeOf(query)))
  handle(IpcInvoke.usageSourceItems, (_e, query: unknown) => {
    const q = isPlainObject(query) ? query : {}
    const path = stringsOf(q.path)
    if (!path?.length) throw new Error('Die Quelle fehlt.')
    return sessions.usageSourceItems({ ...rangeOf(q), filter: filterOf(q.filter), path, limit: typeof q.limit === 'number' ? q.limit : undefined })
  })
  handle(IpcInvoke.usageContext, (_e, id: unknown) => sessions.usageContext(str(id, 'Der Chat')))
  handle(IpcInvoke.usageWindow, (_e, accountId: unknown, key: unknown): UsageWindowHistory | null => {
    const account = str(accountId, 'Der Account')
    const found = providers.windowHistory(account, str(key, 'Das Fenster'))
    if (!found) return null
    return {
      accountId: account,
      window: found.window,
      readings: found.readings,
      curves: found.curves,
      backtest: found.backtest ? { weights: found.backtest.weights, mae: found.backtest.mae, samples: found.backtest.samples, leadMs: found.backtest.leadMs } : null,
      profileHours: found.profile?.hours ?? null,
    }
  })
  handle(IpcInvoke.usageViews, () => dashboards.get())
  handle(IpcInvoke.usageViewsSave, (_e, state: unknown) => dashboards.save(dashboardStateOf(state)))
}
