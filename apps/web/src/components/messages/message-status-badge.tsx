import { StatusBadge } from "~/components/status-badge"
import { MESSAGE_STATUSES, type MessageStatus } from "~/lib/messages"

interface MessageStatusBadgeProps {
  status: MessageStatus
}

export function MessageStatusBadge({ status }: MessageStatusBadgeProps) {
  return <StatusBadge {...MESSAGE_STATUSES[status]} />
}
