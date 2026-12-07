import { Badge } from "@underpin/ui/badge"
import { Card, CardHeader } from "@underpin/ui/card"
import { formatDateTime } from "@underpin/utils"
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
        className="px-5 pt-4"
      />

      <ol className="flex flex-col px-5 pt-2 pb-4">
        {entries.map(entry => (
          <li
            key={entry.id}
            className="flex items-start justify-between gap-4 border-t py-3 first:border-t-0"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <Badge tone={entry.tone} variant="outline" size="sm" dot className="self-start">
                {entry.label}
              </Badge>
              {entry.detail && (
                <span className="break-words text-ink-muted text-xs">{entry.detail}</span>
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
      </ol>
    </Card>
  )
}
