import { StatStrip } from "@underpin/ui/stat-strip"
import type { ReactNode } from "react"

interface CardMetricsProps {
  children: ReactNode
}

/** Keep rate thresholds and status badges readable when the sidebar narrows the card. */
export function CardMetrics({ children }: CardMetricsProps) {
  return (
    <StatStrip
      variant="track"
      row="wide"
      className="[&_[data-label]]:flex-wrap [&_[data-label]]:gap-y-1 [&_.truncate:not([data-value])]:whitespace-normal"
    >
      {children}
    </StatStrip>
  )
}
