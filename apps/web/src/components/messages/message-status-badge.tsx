import { Badge } from "@underpin/ui/badge"
import { MESSAGE_STATUSES, type MessageStatus } from "~/lib/messages"

interface MessageStatusBadgeProps {
  status: MessageStatus
}

/** A message's status, as a dot and its name in the status's tone. */
export function MessageStatusBadge({ status }: MessageStatusBadgeProps) {
  const { label, tone } = MESSAGE_STATUSES[status]

  return (
    <Badge tone={tone} variant="outline" size="sm" dot>
      {label}
    </Badge>
  )
}
