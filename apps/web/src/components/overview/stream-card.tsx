import {
  type DeliverabilityMetric,
  formatRate,
  isHighRate,
  RATE_THRESHOLDS,
  type RateLevel,
} from "@chute/core/deliverability"
import { Badge } from "@underpin/ui/badge"
import { Card, CardHeader } from "@underpin/ui/card"
import {
  SectionHeaderBody,
  SectionHeaderDescription,
  SectionHeaderTitle,
} from "@underpin/ui/section-header"
import { StatStripItem } from "@underpin/ui/stat-strip"
import { formatNumber } from "@underpin/utils"
import { CardMetrics } from "~/components/card-metrics"
import { MESSAGE_STREAMS } from "~/lib/messages"
import {
  formatThresholds,
  METRIC_LABELS,
  RATE_LEVEL_COPY,
  type StreamOverview,
  TOO_FEW_SENDS_COPY,
} from "~/lib/overview"

interface LevelBadgeProps {
  level: RateLevel | null
}

function LevelBadge({ level }: LevelBadgeProps) {
  const { label, tone } = level ? RATE_LEVEL_COPY[level] : TOO_FEW_SENDS_COPY

  return (
    <Badge tone={tone} size="sm" dot>
      {label}
    </Badge>
  )
}

interface AccountMetricsProps {
  /** Undefined while it loads, null for a viewer who may not see the account's figures. */
  account: StreamOverview["account"] | undefined
}

/** AWS judges the whole account, so only its rates are compared with the review and pause lines. */
function AccountMetrics({ account }: AccountMetricsProps) {
  if (account === null) return
  const hasSends = account && account.sends > 0

  return (
    <>
      <CardHeader size="panel">
        <SectionHeaderBody>
          <SectionHeaderTitle as="h3" size="h6">
            Whole SES account (estimate)
          </SectionHeaderTitle>
          <SectionHeaderDescription>
            Chute’s count for this period, across every workspace. AWS calculates its own rates:
            Reputation.BounceRate and Reputation.ComplaintRate in CloudWatch.
          </SectionHeaderDescription>
        </SectionHeaderBody>
      </CardHeader>
      <CardMetrics>
        <StatStripItem
          loading={!account}
          label="Sends"
          value={account && formatNumber(account.sends)}
          hint="From every workspace"
        />
        <StatStripItem
          loading={!account}
          label={METRIC_LABELS.bounce}
          value={hasSends ? formatRate(account.bounceRate) : "–"}
          hint={formatThresholds("bounce")}
          trend={hasSends && <LevelBadge level={account.bounceLevel} />}
        />
        <StatStripItem
          loading={!account}
          label={METRIC_LABELS.complaint}
          value={hasSends ? formatRate(account.complaintRate) : "–"}
          hint={formatThresholds("complaint")}
          trend={hasSends && <LevelBadge level={account.complaintLevel} />}
        />
      </CardMetrics>
    </>
  )
}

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

/** One stream over the period: the workspace's own figures, then the rates of its SES account. */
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
      <AccountMetrics account={metrics?.account} />
    </Card>
  )
}
