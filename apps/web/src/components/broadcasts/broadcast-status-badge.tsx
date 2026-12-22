import type { BroadcastStatus } from "@chute/core/broadcasts"
import { StatusBadge } from "~/components/status-badge"
import { BROADCAST_STATUS_COPY } from "~/lib/broadcasts"

interface BroadcastStatusBadgeProps {
  status: BroadcastStatus
}

export function BroadcastStatusBadge({ status }: BroadcastStatusBadgeProps) {
  return <StatusBadge {...BROADCAST_STATUS_COPY[status]} />
}
