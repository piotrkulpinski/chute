import { formatRate } from "@chute/core/deliverability"
import { Badge } from "@underpin/ui/badge"
import { Card, CardHeader } from "@underpin/ui/card"
import { StatStrip, StatStripItem } from "@underpin/ui/stat-strip"
import { formatNumber } from "@underpin/utils"
import { MESSAGE_STREAMS } from "~/lib/messages"
import {
  formatThresholds,
  METRIC_LABELS,
  RATE_LEVEL_COPY,
  type StreamOverview,
} from "~/lib/overview"

interface LevelBadgeProps {
  level: StreamOverview["bounceLevel"]
}

function LevelBadge({ level }: LevelBadgeProps) {
  const { label, tone } = RATE_LEVEL_COPY[level]

  return (
    <Badge tone={tone} size="sm" dot>
      {label}
    </Badge>
  )
}

interface StreamCardProps {
  stream: StreamOverview["stream"]
  metrics: StreamOverview | undefined
}

/**
 * One stream over the period: what went out, what arrived, and the two rates AWS judges the
 * account by, each against its review and pause lines.
 */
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
      <StatStrip
        variant="track"
        row="wide"
        className="[&_[data-label]]:flex-wrap [&_[data-label]]:gap-y-1 [&_.truncate:not([data-value])]:whitespace-normal"
      >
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
          hint={formatThresholds("bounce")}
          trend={hasSends && <LevelBadge level={metrics.bounceLevel} />}
        />
        <StatStripItem
          loading={!metrics}
          label={METRIC_LABELS.complaint}
          value={hasSends ? formatRate(metrics.complaintRate) : "–"}
          hint={formatThresholds("complaint")}
          trend={hasSends && <LevelBadge level={metrics.complaintLevel} />}
        />
      </StatStrip>
    </Card>
  )
}
