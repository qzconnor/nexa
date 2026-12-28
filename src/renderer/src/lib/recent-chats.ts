const DAY_MS = 86_400_000

/** The stretches of time „Zuletzt“ groups the chats by, the latest first. */
const SPANS = ['Heute', 'Gestern', 'Letzte 7 Tage', 'Letzte 30 Tage', 'Älter'] as const
export type RecentSpan = (typeof SPANS)[number]

/** Midnight at the start of the day `days` before the one of `now`: by the calendar, so summer time doesn't shift it. */
function dayStart(now: number, days: number): number {
  const date = new Date(now)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days).getTime()
}

/** The rows (the latest first) under the day or stretch their chat, or one of its helpers, last changed in; empty ones are left out. */
export function groupByTime<T extends { updatedAt: number }>(rows: readonly T[], now: number): { span: RecentSpan; rows: T[] }[] {
  const starts = [dayStart(now, 0), dayStart(now, 1), dayStart(now, 7), now - 30 * DAY_MS, -Infinity]
  const groups = SPANS.map((span) => ({ span, rows: [] as T[] }))
  for (const row of rows) groups[starts.findIndex((start) => row.updatedAt >= start)]!.rows.push(row)
  return groups.filter((group) => group.rows.length)
}
