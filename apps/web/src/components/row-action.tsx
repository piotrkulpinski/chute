import { Button } from "@underpin/ui/button"
import { Tooltip } from "@underpin/ui/tooltip"
import type { ReactNode } from "react"

interface RowActionProps {
  /** The tooltip, a word: "Revoke". */
  tooltip: string
  /** The accessible name, naming the row: "Revoke API key: Deploy bot". */
  label: string
  icon: ReactNode
  onClick: () => void
}

/** An icon-only action on a list row, named for the row it acts on. */
export function RowAction({ tooltip, label, icon, onClick }: RowActionProps) {
  return (
    <Tooltip tooltip={tooltip}>
      <Button variant="secondary" size="sm" aria-label={label} prefix={icon} onClick={onClick} />
    </Tooltip>
  )
}
