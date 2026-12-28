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

/**
 * Each level as its badge reads. The badge places Chute's estimate against the lines and never
 * reads as the account's status, which `ENFORCEMENT_STATUSES` shows.
 */
export const RATE_LEVEL_COPY = {
  healthy: { label: "Below review line", tone: "success" },
  review: { label: "Past review line", tone: "warning" },
  pause: { label: "Past pause line", tone: "danger" },
} as const satisfies Record<RateLevel, ToneLabel>

/** The badge of an account that sent too little for its rates to mean anything. */
export const TOO_FEW_SENDS_COPY: ToneLabel = { label: "Too few sends", tone: "neutral" }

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
  return `Review near ${formatRate(review)}, pause near ${formatRate(pause)}`
}

export function overviewQuery(workspace: string, period = DEFAULT_OVERVIEW_PERIOD) {
  return orpc.overview.get.queryOptions({ input: { workspace, period } })
}

interface RateWarning {
  stream: StreamOverview["stream"]
  metric: DeliverabilityMetric
  rate: number
  level: Exclude<RateLevel, "healthy">
}

/** Every estimated account rate at or past the review line, the worst first, for the callout. */
export function getRateWarnings(streams: StreamOverview[]): RateWarning[] {
  const warnings = streams.flatMap(({ stream, account }) => {
    if (!account) return []
    const rates = [
      { metric: "bounce" as const, rate: account.bounceRate, level: account.bounceLevel },
      { metric: "complaint" as const, rate: account.complaintRate, level: account.complaintLevel },
    ]

    return rates.flatMap(({ metric, rate, level }) =>
      level === null || level === "healthy" ? [] : [{ stream, metric, rate, level }],
    )
  })

  return warnings.toSorted((first, second) => {
    if (first.level === second.level) return 0
    return first.level === "pause" ? -1 : 1
  })
}
