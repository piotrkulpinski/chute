import {
  type OverviewPeriod,
  summarizeAccountCounts,
  summarizeCounts,
  sumCounts,
} from "@chute/core/deliverability"
import {
  type DailyCounts,
  listDailyCounts,
  listLatestSesAccountSnapshots,
  listWorkspaceStreamCounts,
} from "@chute/database/deliverability"
import { type Stream, STREAMS } from "@chute/database/enums"
import { DAY_MS } from "@underpin/utils"

interface OverviewWindow {
  /** Midnight UTC of the first day. */
  since: Date
  until: Date
  /** Midnight UTC of each day in the period, oldest first, today last. */
  days: Date[]
}

/** The last `period` UTC days up to `now`, today included. */
export function getOverviewWindow(period: OverviewPeriod, now: Date): OverviewWindow {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const days = Array.from({ length: period }, (_, index) => {
    return new Date(today - (period - 1 - index) * DAY_MS)
  })

  return { since: days[0] ?? new Date(today), until: now, days }
}

/** One stream's counts for each day of the window, a day with no sends at zero. */
export function fillDays(rows: DailyCounts[], stream: Stream, days: Date[]) {
  const byDay = new Map(
    rows.filter(row => row.stream === stream).map(row => [row.day.getTime(), row]),
  )

  return days.map(day => {
    const row = byDay.get(day.getTime())
    return {
      day,
      sends: row?.sends ?? 0,
      deliveries: row?.deliveries ?? 0,
      hardBounces: row?.hardBounces ?? 0,
      complaints: row?.complaints ?? 0,
    }
  })
}

interface OverviewOptions {
  workspaceId: string
  period: OverviewPeriod
  /**
   * Whether to read the SES accounts. An account serves every workspace on its stream, so its
   * quota, sending figures and rates say something about the other workspaces too.
   */
  withAccounts: boolean
  now?: Date
}

export async function getOverview({
  workspaceId,
  period,
  withAccounts,
  now = new Date(),
}: OverviewOptions) {
  const window = getOverviewWindow(period, now)
  const [rows, accounts, accountRows] = await Promise.all([
    listDailyCounts(workspaceId, window),
    withAccounts ? listLatestSesAccountSnapshots() : [],
    withAccounts ? listWorkspaceStreamCounts(window) : null,
  ])

  const streams = STREAMS.map(stream => {
    const daily = fillDays(rows, stream, window.days)
    const account =
      accountRows &&
      summarizeAccountCounts(sumCounts(accountRows.filter(row => row.stream === stream)))

    return { stream, ...summarizeCounts(sumCounts(daily)), daily, account }
  })

  return { period, since: window.since, until: window.until, streams, accounts }
}
