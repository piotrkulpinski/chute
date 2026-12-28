import { formatNumber, MINUTE_MS } from "@underpin/utils"

/**
 * The rates that decide whether SES keeps sending for an account, and the lines they are judged
 * against. AWS reviews an account whose hard bounce rate reaches 5% and may pause it at 10%. For
 * complaints the lines are 0.1% and 0.5%. Chute alerts well before either review, at 2% and 0.05%.
 */

export type DeliverabilityMetric = "bounce" | "complaint"

/** Where a rate stands against AWS's lines: fine, under review, or at risk of a pause. */
export const RATE_LEVELS = ["healthy", "review", "pause"] as const

export type RateLevel = (typeof RATE_LEVELS)[number]

interface RateThresholds {
  /** Chute's own early warning, below AWS's review line. */
  alert: number
  /** AWS puts the account under review. */
  review: number
  /** AWS may pause sending for the account. */
  pause: number
}

/** Each metric's lines, as fractions (0.05 is 5%). Bounces count only hard (permanent) ones. */
export const RATE_THRESHOLDS = {
  bounce: { alert: 0.02, review: 0.05, pause: 0.1 },
  complaint: { alert: 0.0005, review: 0.001, pause: 0.005 },
} as const satisfies Record<DeliverabilityMetric, RateThresholds>

/**
 * The fewest sends a period needs before its rates can raise an alert. Below it, one bounce in
 * a handful of sends reads as a double-digit rate that says nothing about the account.
 */
export const ALERT_MIN_SENDS = 100

/**
 * The fewest sends an account needs before a rate is placed against AWS's lines. Complaints need
 * more: their lines are so low that a single one in 1,000 sends already reaches the review line.
 */
export const LEVEL_MIN_SENDS = {
  bounce: ALERT_MIN_SENDS,
  complaint: 2000,
} as const satisfies Record<DeliverabilityMetric, number>

/**
 * How far under the alert line a rate must fall before its alert resolves, as a share of the
 * line. A rate that hovers at the line would otherwise open and resolve an alert on every check.
 */
const ALERT_RESOLVE_RATIO = 0.8

/** The periods the overview reads, as the number of days up to now. */
export const OVERVIEW_PERIODS = [7, 30, 90] as const

export type OverviewPeriod = (typeof OVERVIEW_PERIODS)[number]

export const DEFAULT_OVERVIEW_PERIOD: OverviewPeriod = 30

/** How often the API reads each SES account's status and quota, in minutes. */
export const SES_ACCOUNT_SYNC_MINUTES = 15

/**
 * When an account snapshot stops being current: once two scheduled reads in a row are missing.
 * One missing read is normal while its retries run.
 */
export function getSesAccountStaleAt(checkedAt: Date) {
  return checkedAt.getTime() + 2 * SES_ACCOUNT_SYNC_MINUTES * MINUTE_MS
}

/**
 * What a period's messages came to. `sends` counts the messages SES accepted, and each other
 * figure counts the messages among them with at least one such event, so a rate never passes 100%.
 */
export interface DeliverabilityCounts {
  sends: number
  deliveries: number
  /** Permanent bounces only: a transient bounce may still deliver, and AWS leaves it out. */
  hardBounces: number
  complaints: number
}

const EMPTY_COUNTS: DeliverabilityCounts = {
  sends: 0,
  deliveries: 0,
  hardBounces: 0,
  complaints: 0,
}

/** The share of `total` that `count` is, as a fraction. Zero when nothing was sent. */
export function getRate(count: number, total: number) {
  if (total <= 0) return 0
  return count / total
}

/**
 * A rate as a percentage with up to two decimals ("2.41%", "0.05%"), which is as fine as the
 * complaint lines go.
 */
export function formatRate(rate: number) {
  return formatNumber(rate, { style: "percent", maximumFractionDigits: 2 })
}

/** Where an account's rate stands, or null with fewer than `LEVEL_MIN_SENDS` sends. */
export function findRateLevel(
  metric: DeliverabilityMetric,
  rate: number,
  sends: number,
): RateLevel | null {
  if (sends < LEVEL_MIN_SENDS[metric]) return null

  const { review, pause } = RATE_THRESHOLDS[metric]
  if (rate >= pause) return "pause"
  if (rate >= review) return "review"
  return "healthy"
}

/**
 * Whether a rate is past Chute's alert line. A period with fewer than `ALERT_MIN_SENDS` sends
 * never alerts, whatever its rate.
 */
export function isAlertRate(metric: DeliverabilityMetric, rate: number, sends: number) {
  return sends >= ALERT_MIN_SENDS && rate > RATE_THRESHOLDS[metric].alert
}

/** The fewest hard bounces or complaints a high rate needs, so one bad address never makes one. */
const HIGH_RATE_MIN_EVENTS = 3

/**
 * Whether a workspace's own rate stands out: past Chute's alert line on several events. It has no
 * minimum volume, so it also marks a workspace that sends too little to raise an alert.
 */
export function isHighRate(metric: DeliverabilityMetric, count: number, sends: number) {
  return count >= HIGH_RATE_MIN_EVENTS && getRate(count, sends) > RATE_THRESHOLDS[metric].alert
}

/**
 * Whether a rate has fallen far enough under Chute's alert line to resolve an open alert. A
 * period with fewer than `ALERT_MIN_SENDS` sends never resolves one: too few sends say nothing
 * about the account, so the alert stays open until the volume returns.
 */
export function isResolvedRate(metric: DeliverabilityMetric, rate: number, sends: number) {
  return sends >= ALERT_MIN_SENDS && rate <= RATE_THRESHOLDS[metric].alert * ALERT_RESOLVE_RATIO
}

export function sumCounts(buckets: DeliverabilityCounts[]): DeliverabilityCounts {
  return buckets.reduce(
    (total, bucket) => ({
      sends: total.sends + bucket.sends,
      deliveries: total.deliveries + bucket.deliveries,
      hardBounces: total.hardBounces + bucket.hardBounces,
      complaints: total.complaints + bucket.complaints,
    }),
    EMPTY_COUNTS,
  )
}

/** A period's counts with its rates, as fractions of its sends. */
export function summarizeCounts(counts: DeliverabilityCounts) {
  return {
    ...counts,
    deliveryRate: getRate(counts.deliveries, counts.sends),
    bounceRate: getRate(counts.hardBounces, counts.sends),
    complaintRate: getRate(counts.complaints, counts.sends),
  }
}

/**
 * The summary of a whole SES account, with where each rate stands against AWS's lines. AWS judges
 * an account and never one workspace, so pass the counts of every workspace that sends through it.
 */
export function summarizeAccountCounts(counts: DeliverabilityCounts) {
  const summary = summarizeCounts(counts)

  return {
    ...summary,
    bounceLevel: findRateLevel("bounce", summary.bounceRate, counts.sends),
    complaintLevel: findRateLevel("complaint", summary.complaintRate, counts.sends),
  }
}

/**
 * The automatic stop of a sending broadcast: it pauses itself once its hard bounce or complaint
 * rate passes the line, measured as a share of its sent copies and only after enough deliveries
 * that one early bounce cannot stop a send. The lines are Chute's alert lines, so a broadcast
 * stops where the account would start alerting.
 */
export const BROADCAST_SAFETY_STOP = {
  minDeliveries: 500,
  bounce: RATE_THRESHOLDS.bounce.alert,
  complaint: RATE_THRESHOLDS.complaint.alert,
} as const

const SAFETY_STOP_LABELS: Record<DeliverabilityMetric, string> = {
  bounce: "hard bounce rate",
  complaint: "complaint rate",
}

/**
 * Why a broadcast's copies stop its send, for a person to read, or undefined while they do not:
 * fewer than `BROADCAST_SAFETY_STOP.minDeliveries` deliveries, or both rates at or under their
 * lines.
 */
export function findSafetyStopReason(counts: DeliverabilityCounts) {
  if (counts.deliveries < BROADCAST_SAFETY_STOP.minDeliveries) return

  const metrics = [
    ["bounce", counts.hardBounces],
    ["complaint", counts.complaints],
  ] as const

  for (const [metric, count] of metrics) {
    const rate = getRate(count, counts.sends)
    const line = BROADCAST_SAFETY_STOP[metric]
    if (rate <= line) continue

    return `Its ${SAFETY_STOP_LABELS[metric]} reached ${formatRate(rate)} (${formatNumber(count)} of ${formatNumber(counts.sends)} sent), past the safety stop at ${formatRate(line)}.`
  }
}
