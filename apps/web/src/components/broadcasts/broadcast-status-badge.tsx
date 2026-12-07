import type { BroadcastStatus } from "@chute/core/broadcasts"
import { Badge } from "@underpin/ui/badge"
import { BROADCAST_STATUS_COPY } from "~/lib/broadcasts"

interface BroadcastStatusBadgeProps {
  status: BroadcastStatus
}

/** A broadcast's status, as a dot and its name in the status's tone. */
export function BroadcastStatusBadge({ status }: BroadcastStatusBadgeProps) {
  const { label, tone } = BROADCAST_STATUS_COPY[status]

  return (
    <Badge tone={tone} variant="outline" size="sm" dot>
      {label}
    </Badge>
  )
}
