import { Badge } from "@underpin/ui/badge"
import type { Tone } from "@underpin/ui/tone"

interface StatusBadgeProps {
  label: string
  tone: Tone
  className?: string
}

/** A status, as a dot and its name in the status's tone. */
export function StatusBadge({ label, tone, className }: StatusBadgeProps) {
  return (
    <Badge tone={tone} variant="outline" size="sm" dot className={className}>
      {label}
    </Badge>
  )
}
