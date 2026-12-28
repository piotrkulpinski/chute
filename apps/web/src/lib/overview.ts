import {
  type DeliverabilityMetric,
  DEFAULT_OVERVIEW_PERIOD,
  formatRate,
  OVERVIEW_PERIODS,
  RATE_THRESHOLDS,
  type RateLevel,
} from "@chute/core/deliverability"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppOutputs } from "~/lib/api-contract"
import type { ToneLabel } from "~/lib/tone"

export type Overview = AppOutputs["overview"]["get"]

export type StreamOverview = Overview["streams"][number]

export type SesAccount = Overview["accounts"][number]

type HighRateLevel = Exclude<RateLevel, "healthy">

/**
 * Each level past a line as its badge reads. It never reads as the account's status, which
 * `ENFORCEMENT_STATUSES` shows.
 */
export const RATE_LEVEL_COPY = {
  review: { label: "Past review line", tone: "warning" },
  pause: { label: "Past pause line", tone: "danger" },
} as const satisfies Record<HighRateLevel, ToneLabel>

export const METRIC_LABELS = {
  bounce: "Hard bounce rate",
  complaint: "Complaint rate",
} as const satisfies Record<DeliverabilityMetric, string>

export const ENFORCEMENT_STATUSES = {
  healthy: { label: "Healthy", tone: "success" },
  probation: { label: "On probation", tone: "warning" },
  shutdown: { label: "Shut down", tone: "danger" },
  unknown: { label: "Unknown", tone: "neutral" },
} as const satisfies Record<SesAccount["enforcementStatus"], ToneLabel>

export const PERIOD_OPTIONS = OVERVIEW_PERIODS.map(days => ({
  value: days,
  label: `Last ${days} days`,
}))

export const overviewSearchSchema = z.object({
  period: z
    .literal([...OVERVIEW_PERIODS])
    .optional()
    .catch(undefined),
})

export function formatThresholds(metric: DeliverabilityMetric) {
  const { review, pause } = RATE_THRESHOLDS[metric]
  return `review near ${formatRate(review)}, pause near ${formatRate(pause)}`
}

export function overviewQuery(workspace: string, period = DEFAULT_OVERVIEW_PERIOD) {
  return orpc.overview.get.queryOptions({ input: { workspace, period } })
}

interface RateWarning {
  stream: SesAccount["stream"]
  metric: DeliverabilityMetric
  rate: number
  level: HighRateLevel
  measuredAt: Date | null
}

/** Every account rate at or past the review line, the worst first, for the page's callout. */
export function getRateWarnings(accounts: SesAccount[]): RateWarning[] {
  const warnings = accounts.flatMap(account => {
    const { stream, ratesMeasuredAt: measuredAt } = account
    const rates = [
      { metric: "bounce" as const, rate: account.bounceRate, level: account.bounceLevel },
      { metric: "complaint" as const, rate: account.complaintRate, level: account.complaintLevel },
    ]

    return rates.flatMap(({ metric, rate, level }) =>
      rate === null || level === null || level === "healthy"
        ? []
        : [{ stream, metric, rate, level, measuredAt }],
    )
  })

  return warnings.toSorted((first, second) => {
    if (first.level === second.level) return 0
    return first.level === "pause" ? -1 : 1
  })
}
