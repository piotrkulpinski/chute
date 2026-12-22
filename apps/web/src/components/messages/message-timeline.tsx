import { Badge } from "@underpin/ui/badge"
import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import type { IconComponent } from "@underpin/ui/icon"
import {
  AlertCircleIcon,
  AlertIcon,
  ArrowUpRightIcon,
  CancelCircleIcon,
  CheckIcon,
  DashIcon,
} from "@underpin/ui/icons"
import { formatDateTime } from "@underpin/utils"
import { ClockIcon, PaperPlaneIcon } from "~/lib/icons"
import { getTimeline, type MessageDetail, type TimelineEntry } from "~/lib/messages"

const EVENT_ICONS = {
  queued: ClockIcon,
  sent: PaperPlaneIcon,
  delivery: CheckIcon,
  bounce: AlertCircleIcon,
  complaint: AlertIcon,
  click: ArrowUpRightIcon,
  failed: CancelCircleIcon,
  skipped: DashIcon,
} satisfies Record<TimelineEntry["type"], IconComponent>

interface MessageTimelineProps {
  message: MessageDetail
}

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
      <CardPanel render={<ol />} className="@container">
        {entries.map(entry => {
          const Icon = EVENT_ICONS[entry.type]
          return (
            <li
              key={entry.id}
              className="relative flex items-start gap-3 pb-5 last:pb-0 after:absolute after:start-3 after:top-7 after:-bottom-1 after:w-px after:bg-edge last:after:hidden"
            >
              <Badge
                tone={entry.tone}
                className="size-6 shrink-0 justify-center rounded-full p-0"
                aria-hidden="true"
              >
                <Icon className="size-3.5" />
              </Badge>
              <div className="min-w-0 flex-1">
                <div className="flex min-h-6 flex-col justify-center gap-x-4 gap-y-0.5 @sm:flex-row @sm:items-center @sm:justify-between">
                  <span className="font-medium text-copy">{entry.label}</span>
                  <time
                    dateTime={entry.date.toISOString()}
                    className="text-ink-muted text-xs tabular-nums"
                  >
                    {formatDateTime(entry.date, { timeStyle: "medium", dateStyle: "medium" })}
                  </time>
                </div>
                {entry.detail && (
                  <p className="mt-1 text-ink-muted text-xs wrap-anywhere">{entry.detail}</p>
                )}
              </div>
            </li>
          )
        })}
      </CardPanel>
    </Card>
  )
}
