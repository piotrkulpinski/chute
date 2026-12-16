import { Badge } from "@underpin/ui/badge"
import type { Tone } from "@underpin/ui/tone"

interface StatusBadgeProps {
  label: string
  tone: Tone
}

export function StatusBadge({ label, tone }: StatusBadgeProps) {
  return (
    <Badge tone={tone} variant="outline" size="sm" dot>
      {label}
    </Badge>
  )
}
