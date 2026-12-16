import { DataTableRowLink } from "@underpin/ui/data-table"
import { RelativeTime } from "@underpin/ui/relative-time"
import { TableDateCell } from "@underpin/ui/table"
import { useEffect, useState } from "react"
import { getTableTime } from "~/lib/table-time"

interface TableTimeCellProps {
  date: Date
  linked?: boolean
}

function TableTime({ date, linked }: TableTimeCellProps) {
  const [now, setNow] = useState(Date.now)
  const { label, nextChange } = getTableTime(date, now)

  useEffect(() => {
    if (nextChange === undefined) return
    const timer = setTimeout(
      () => setNow(Math.max(Date.now(), nextChange)),
      nextChange - Date.now(),
    )
    return () => clearTimeout(timer)
  }, [nextChange])

  // Keep the timestamp above the row link so the tooltip and row navigation both work.
  return (
    <RelativeTime
      date={date}
      className="relative whitespace-nowrap"
      tabIndex={linked ? undefined : 0}
    >
      {linked ? <DataTableRowLink>{label}</DataTableRowLink> : label}
    </RelativeTime>
  )
}

export function TableTimeCell(props: TableTimeCellProps) {
  return (
    <TableDateCell>
      <TableTime key={props.date.getTime()} {...props} />
    </TableDateCell>
  )
}
