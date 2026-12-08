import { StatusBadge } from "~/components/status-badge"
import { CONTACT_STATUSES, type ContactStatus } from "~/lib/contacts"

interface ContactStatusBadgeProps {
  status: ContactStatus
}

export function ContactStatusBadge({ status }: ContactStatusBadgeProps) {
  return <StatusBadge {...CONTACT_STATUSES[status]} />
}
