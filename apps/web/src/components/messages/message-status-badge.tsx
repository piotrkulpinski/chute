import { StatusBadge } from "~/components/status-badge"
import { getMessageStatusLabel, type Message } from "~/lib/messages"

interface MessageStatusBadgeProps {
  message: Pick<Message, "status" | "scheduledAt">
}

export function MessageStatusBadge({ message }: MessageStatusBadgeProps) {
  return <StatusBadge {...getMessageStatusLabel(message)} />
}
