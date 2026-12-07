import {
  type DeliverabilityMetric,
  DEFAULT_OVERVIEW_PERIOD,
  formatRate,
  OVERVIEW_PERIODS,
  RATE_THRESHOLDS,
  type RateLevel,
} from "@chute/core/deliverability"
import type { Tone } from "@underpin/ui/tone"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppOutputs } from "~/lib/api-contract"

export type Overview = AppOutputs["overview"]["get"]

export type StreamOverview = Overview["streams"][number]

export type SesAccount = Overview["accounts"][number]

interface LevelCopy {
  label: string
  tone: Tone
}

/**
 * Each level as its badge reads. The badge places the rate against AWS's lines and claims
 * nothing about the account: only AWS decides whether it is under review.
 */
export const RATE_LEVEL_COPY = {
  healthy: { label: "Healthy", tone: "success" },
  review: { label: "Past review line", tone: "warning" },
  pause: { label: "Past pause line", tone: "danger" },
} as const satisfies Record<RateLevel, LevelCopy>

export const METRIC_LABELS = {
  bounce: "Hard bounce rate",
  complaint: "Complaint rate",
} as const satisfies Record<DeliverabilityMetric, string>

export const ENFORCEMENT_STATUSES = {
  healthy: { label: "Healthy", tone: "success" },
  probation: { label: "On probation", tone: "warning" },
  shutdown: { label: "Shut down", tone: "danger" },
  unknown: { label: "Unknown", tone: "neutral" },
} as const satisfies Record<SesAccount["enforcementStatus"], LevelCopy>

export const PERIOD_OPTIONS = OVERVIEW_PERIODS.map(days => ({
  value: days,
  label: `Last ${days} days`,
}))

/** The overview's search params: the period, a stale value dropped for the default. */
export const overviewSearchSchema = z.object({
  period: z
    .literal([...OVERVIEW_PERIODS])
    .optional()
    .catch(undefined),
})

/** AWS's lines for a metric, as the line under its rate says them. */
export function formatThresholds(metric: DeliverabilityMetric) {
  const { review, pause } = RATE_THRESHOLDS[metric]
  return `Review at ${formatRate(review)}, pause at ${formatRate(pause)}`
}

/** The overview of a workspace over a period. */
export function overviewQuery(workspace: string, period = DEFAULT_OVERVIEW_PERIOD) {
  return orpc.overview.get.queryOptions({ input: { workspace, period } })
}

interface RateWarning {
  stream: StreamOverview["stream"]
  metric: DeliverabilityMetric
  rate: number
  level: Exclude<RateLevel, "healthy">
}

/** Every rate at or past AWS's review line, the worst first, for the callout over the page. */
export function getRateWarnings(streams: StreamOverview[]): RateWarning[] {
  const warnings = streams.flatMap(stream => {
    const rates = [
      { metric: "bounce" as const, rate: stream.bounceRate, level: stream.bounceLevel },
      { metric: "complaint" as const, rate: stream.complaintRate, level: stream.complaintLevel },
    ]

    return rates.flatMap(({ metric, rate, level }) =>
      level === "healthy" ? [] : [{ stream: stream.stream, metric, rate, level }],
    )
  })

  return warnings.toSorted((first, second) => {
    if (first.level === second.level) return 0
    return first.level === "pause" ? -1 : 1
  })
}
