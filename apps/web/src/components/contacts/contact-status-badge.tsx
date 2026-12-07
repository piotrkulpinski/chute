import { Badge } from "@underpin/ui/badge"
import { CONTACT_STATUSES, type ContactStatus } from "~/lib/contacts"

interface ContactStatusBadgeProps {
  status: ContactStatus
}

/** A contact's status, as a dot and its name in the status's tone. */
export function ContactStatusBadge({ status }: ContactStatusBadgeProps) {
  const { label, tone } = CONTACT_STATUSES[status]

  return (
    <Badge tone={tone} variant="outline" size="sm" dot>
      {label}
    </Badge>
  )
}
