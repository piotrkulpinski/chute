import {
  type DeliverabilityMetric,
  formatRate,
  getRate,
  isAlertRate,
  isResolvedRate,
  RATE_THRESHOLDS,
} from "@chute/core/deliverability"
import {
  findOpenRateAlert,
  listWorkspaceStreamCounts,
  markRateAlertNotified,
  openRateAlert,
  resolveRateAlert,
  type WorkspaceStreamCounts,
} from "@chute/database/deliverability"
import { DAY_MS } from "@underpin/utils"
import { z } from "zod"
import { type AlertSender, getAlertSenders, sendAlert } from "../lib/alerts"
import { defineJob } from "../lib/jobs"

/**
 * Every 15 minutes, compares each workspace's hard bounce and complaint rates per stream over the
 * last 7 days with Chute's alert lines (2% and 0.05%). A rate that crosses its line opens an
 * alert and posts it until a channel takes it. The alert resolves, and says so once, only when
 * the rate falls well under the line on enough sends: a rate hovering at the line, or a quiet
 * week, leaves it open.
 */

interface CheckRateAlertsOptions {
  senders?: AlertSender[]
  now?: Date
}

/** How far back the rates reach. */
const ALERT_WINDOW_DAYS = 7

const METRICS: DeliverabilityMetric[] = ["bounce", "complaint"]

const METRIC_NAMES = {
  bounce: "hard bounce rate",
  complaint: "complaint rate",
} as const satisfies Record<DeliverabilityMetric, string>

const SENDERS = getAlertSenders()

function getMetricCount(counts: WorkspaceStreamCounts, metric: DeliverabilityMetric) {
  return metric === "bounce" ? counts.hardBounces : counts.complaints
}

/** The alert's text, with the figures behind the rate and AWS's next line. */
export function formatAlert(counts: WorkspaceStreamCounts, metric: DeliverabilityMetric) {
  const count = getMetricCount(counts, metric)
  const rate = getRate(count, counts.sends)
  const { alert, review } = RATE_THRESHOLDS[metric]

  return [
    `${counts.workspaceName} (${counts.stream}): the ${METRIC_NAMES[metric]} is ${formatRate(rate)}`,
    `over the last ${ALERT_WINDOW_DAYS} days, ${count} of ${counts.sends} sends.`,
    `Chute alerts above ${formatRate(alert)}, and AWS reviews the account at ${formatRate(review)}.`,
  ].join(" ")
}

/** Opens or resolves the alert of each workspace, stream and metric, and posts what changed. */
export async function checkRateAlerts({
  senders = SENDERS,
  now = new Date(),
}: CheckRateAlertsOptions = {}) {
  const window = { since: new Date(now.getTime() - ALERT_WINDOW_DAYS * DAY_MS), until: now }

  for (const counts of await listWorkspaceStreamCounts(window)) {
    for (const metric of METRICS) {
      const key = { workspaceId: counts.workspaceId, stream: counts.stream, metric }
      const rate = getRate(getMetricCount(counts, metric), counts.sends)

      if (isAlertRate(metric, rate, counts.sends)) {
        const alert =
          (await findOpenRateAlert(key)) ??
          (await openRateAlert({ ...key, rate, sends: counts.sends }))

        // A post that failed on every channel leaves the alert unnotified, and the next check
        // posts it again.
        if (alert && !alert.notifiedAt && (await sendAlert(senders, formatAlert(counts, metric)))) {
          await markRateAlertNotified(alert.id)
        }
        continue
      }

      if (!isResolvedRate(metric, rate, counts.sends)) continue

      const resolved = await resolveRateAlert(key)
      // An alert no channel ever took resolves quietly: nobody heard it open.
      if (resolved?.notifiedAt) {
        await sendAlert(
          senders,
          `${counts.workspaceName} (${counts.stream}): the ${METRIC_NAMES[metric]} is back under the alert line at ${formatRate(rate)}.`,
        )
      }
    }
  }
}

defineJob({
  name: "deliverability.check-rates",
  input: z.object({}),
  retry: { retryLimit: 2, retryDelay: 60, retryBackoff: false, expireInSeconds: 120 },
  schedule: "*/15 * * * *",
  handler: () => checkRateAlerts(),
})
