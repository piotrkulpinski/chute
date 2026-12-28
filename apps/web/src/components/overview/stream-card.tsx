import {
  type DeliverabilityMetric,
  formatRate,
  isHighRate,
  RATE_THRESHOLDS,
} from "@chute/core/deliverability"
import { Badge } from "@underpin/ui/badge"
import { Card, CardHeader } from "@underpin/ui/card"
import { StatStripItem } from "@underpin/ui/stat-strip"
import { formatNumber } from "@underpin/utils"
import { CardMetrics } from "~/components/card-metrics"
import { MESSAGE_STREAMS } from "~/lib/messages"
import { METRIC_LABELS, type StreamOverview } from "~/lib/overview"

interface HighRateBadgeProps {
  metric: DeliverabilityMetric
}

function HighRateBadge({ metric }: HighRateBadgeProps) {
  return (
    <Badge tone="warning" size="sm" dot>
      Above {formatRate(RATE_THRESHOLDS[metric].alert)}
    </Badge>
  )
}

function formatShareOfSends(count: number, sends: number) {
  return `${formatNumber(count)} of ${formatNumber(sends)} sends`
}

interface StreamCardProps {
  stream: StreamOverview["stream"]
  metrics: StreamOverview | undefined
}

/** One stream over the period, with the workspace's own figures. */
export function StreamCard({ stream, metrics }: StreamCardProps) {
  const name = MESSAGE_STREAMS[stream]
  const hasSends = metrics && metrics.sends > 0

  return (
    <Card aria-busy={!metrics}>
      <CardHeader
        size="panel"
        title={name}
        description={
          stream === "transactional"
            ? "Sign-in links, receipts and other mail an app sends one at a time."
            : "Newsletters and other mail sent to a list."
        }
      />
      <CardMetrics>
        <StatStripItem
          loading={!metrics}
          label="Sends"
          value={metrics && formatNumber(metrics.sends)}
          hint="Accepted by SES"
        />
        <StatStripItem
          loading={!metrics}
          label="Delivered"
          value={hasSends ? formatRate(metrics.deliveryRate) : "–"}
          hint={metrics && `${formatNumber(metrics.deliveries)} reached the mail server`}
        />
        <StatStripItem
          loading={!metrics}
          label={METRIC_LABELS.bounce}
          value={hasSends ? formatRate(metrics.bounceRate) : "–"}
          hint={metrics && formatShareOfSends(metrics.hardBounces, metrics.sends)}
          trend={
            metrics &&
            isHighRate("bounce", metrics.hardBounces, metrics.sends) && (
              <HighRateBadge metric="bounce" />
            )
          }
        />
        <StatStripItem
          loading={!metrics}
          label={METRIC_LABELS.complaint}
          value={hasSends ? formatRate(metrics.complaintRate) : "–"}
          hint={metrics && formatShareOfSends(metrics.complaints, metrics.sends)}
          trend={
            metrics &&
            isHighRate("complaint", metrics.complaints, metrics.sends) && (
              <HighRateBadge metric="complaint" />
            )
          }
        />
      </CardMetrics>
    </Card>
  )
}
