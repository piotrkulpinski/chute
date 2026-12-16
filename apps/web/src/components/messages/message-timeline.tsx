import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { formatDateTime } from "@underpin/utils"
import { StatusBadge } from "~/components/status-badge"
import { getTimeline, type MessageDetail } from "~/lib/messages"

interface MessageTimelineProps {
  message: MessageDetail
}

/** What happened to the message, oldest first: stored, accepted by SES, then each event. */
export function MessageTimeline({ message }: MessageTimelineProps) {
  const entries = getTimeline(message)
  const isWaiting = message.status === "sent" && message.events.length === 0

  return (
    <Card>
      <CardHeader
        size="panel"
        title="Timeline"
        description={isWaiting ? "SES has not reported a delivery or a bounce yet." : undefined}
      />

      <CardPanel render={<ol />} className="@container divide-y py-0">
        {entries.map(entry => (
          <li
            key={entry.id}
            className="flex flex-col items-start justify-between gap-x-4 gap-y-1 py-4 @xs:flex-row"
          >
            <div className="flex min-w-0 flex-col items-start gap-1">
              <StatusBadge label={entry.label} tone={entry.tone} />
              {entry.detail && (
                <span className="text-ink-muted text-xs wrap-anywhere">{entry.detail}</span>
              )}
            </div>
            <time
              dateTime={entry.date.toISOString()}
              className="shrink-0 text-ink-muted text-xs tabular-nums"
            >
              {formatDateTime(entry.date, { timeStyle: "medium", dateStyle: "medium" })}
            </time>
          </li>
        ))}
      </CardPanel>
    </Card>
  )
}
