import { dashboardStateOf, type DashboardState } from '@shared/usage-dashboard'
import { readJsonGuardedSync, writeJsonAtomic } from '../lib/json-file'

/** The usage page's views (`usage-dashboards.json`): the user's tiles, stretches of time and filters. */
export class UsageDashboards {
  private state: DashboardState
  private saving: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {
    this.state = dashboardStateOf(readJsonGuardedSync<unknown>(file))
  }

  get(): DashboardState {
    return this.state
  }

  /** Takes the views as the page sends them, checked, and keeps them. */
  async save(raw: unknown): Promise<DashboardState> {
    this.state = dashboardStateOf(raw)
    const data = { version: 1, ...this.state }
    this.saving = this.saving.then(() => writeJsonAtomic(this.file, data)).catch((error) => console.warn('[usage] views could not be saved', error))
    await this.saving
    return this.state
  }
}
