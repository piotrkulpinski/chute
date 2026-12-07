import { formatRate } from "@chute/core/deliverability"
import { Badge } from "@underpin/ui/badge"
import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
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
  stream: StreamOverview
}

/**
 * One stream over the period: what went out, what arrived, and the two rates AWS judges the
 * account by, each against its review and pause lines.
 */
export function StreamCard({ stream }: StreamCardProps) {
  const name = MESSAGE_STREAMS[stream.stream]

  return (
    <Card>
      <CardHeader
        size="panel"
        title={name}
        description={
          stream.stream === "transactional"
            ? "Sign-in links, receipts and other mail an app sends one at a time."
            : "Newsletters and other mail sent to a list."
        }
        className="px-5 pt-4"
      />
      <CardPanel size="none" className="border-t-0 p-1">
        <StatStrip variant="plain">
          <StatStripItem label="Sends" value={formatNumber(stream.sends)} hint="Accepted by SES" />
          <StatStripItem
            label="Delivered"
            value={stream.sends > 0 ? formatRate(stream.deliveryRate) : "–"}
            hint={`${formatNumber(stream.deliveries)} reached the mail server`}
          />
          <StatStripItem
            label={METRIC_LABELS.bounce}
            value={stream.sends > 0 ? formatRate(stream.bounceRate) : "–"}
            hint={formatThresholds("bounce")}
            trend={stream.sends > 0 && <LevelBadge level={stream.bounceLevel} />}
          />
          <StatStripItem
            label={METRIC_LABELS.complaint}
            value={stream.sends > 0 ? formatRate(stream.complaintRate) : "–"}
            hint={formatThresholds("complaint")}
            trend={stream.sends > 0 && <LevelBadge level={stream.complaintLevel} />}
          />
        </StatStrip>
      </CardPanel>
    </Card>
  )
}
