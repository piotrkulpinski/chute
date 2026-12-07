import { BROADCAST_SAFETY_STOP, formatRate, getRate } from "@chute/core/deliverability"
import { useQuery } from "@tanstack/react-query"
import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { StatStrip, StatStripItem } from "@underpin/ui/stat-strip"
import { formatNumber } from "@underpin/utils"
import { broadcastResultsQuery } from "~/lib/broadcasts"

/** How often the figures refresh while the broadcast sends. */
const SENDING_REFRESH_MS = 15_000

const SAFETY_STOP_HINT = `The send pauses past ${formatRate(BROADCAST_SAFETY_STOP.bounce)} hard bounces or ${formatRate(BROADCAST_SAFETY_STOP.complaint)} complaints, after ${formatNumber(BROADCAST_SAFETY_STOP.minDeliveries)} deliveries.`

/** A count with its share of `total`, or a dash before anything went out. */
function formatShare(count: number, total: number) {
  if (total === 0) return "–"
  return `${formatNumber(count)} (${formatRate(getRate(count, total))})`
}

interface ResultsCardProps {
  workspace: string
  broadcastId: string
  /** Whether copies still go out, so the figures refresh while the page is open. */
  isSending: boolean
}

/**
 * What a broadcast's copies came to: how many went out and arrived, the two rates the safety
 * stop judges it by, and what readers did. Each figure counts a recipient once.
 */
export function ResultsCard({ workspace, broadcastId, isSending }: ResultsCardProps) {
  const { data: results, isPending } = useQuery({
    ...broadcastResultsQuery(workspace, broadcastId),
    refetchInterval: isSending ? SENDING_REFRESH_MS : false,
  })

  const sent = results?.sent ?? 0
  const delivered = results?.delivered ?? 0

  return (
    <Card>
      <CardHeader
        size="panel"
        title="Results"
        description={SAFETY_STOP_HINT}
        className="px-5 pt-4"
      />
      <CardPanel size="none" className="border-t-0 p-1">
        <StatStrip variant="track">
          <StatStripItem
            label="Recipients"
            value={results?.recipients ?? 0}
            hint={
              results && results.queued > 0
                ? `${formatNumber(results.queued)} still queued`
                : "Copies frozen"
            }
            loading={isPending}
          />
          <StatStripItem label="Sent" value={sent} hint="Accepted by SES" loading={isPending} />
          <StatStripItem
            label="Delivered"
            value={delivered}
            hint={sent > 0 ? `${formatRate(getRate(delivered, sent))} of sent` : undefined}
            loading={isPending}
          />
          <StatStripItem
            label="Failed"
            value={results?.failed ?? 0}
            hint="Refused or never sent"
            loading={isPending}
          />
        </StatStrip>
        <StatStrip variant="track">
          <StatStripItem
            label="Hard bounces"
            value={formatShare(results?.bounced ?? 0, sent)}
            hint={`Stops past ${formatRate(BROADCAST_SAFETY_STOP.bounce)} of sent`}
            loading={isPending}
          />
          <StatStripItem
            label="Complaints"
            value={formatShare(results?.complained ?? 0, sent)}
            hint={`Stops past ${formatRate(BROADCAST_SAFETY_STOP.complaint)} of sent`}
            loading={isPending}
          />
          <StatStripItem
            label="Clicked"
            value={formatShare(results?.clicked ?? 0, delivered)}
            hint="Readers who clicked a link"
            loading={isPending}
          />
          <StatStripItem
            label="Unsubscribed"
            value={formatShare(results?.unsubscribed ?? 0, delivered)}
            hint="Left the topic after it"
            loading={isPending}
          />
        </StatStrip>
      </CardPanel>
    </Card>
  )
}
