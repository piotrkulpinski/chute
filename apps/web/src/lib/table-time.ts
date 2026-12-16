import { formatAgo } from "@underpin/ui/day"
import { figureColumn } from "@underpin/ui/table-columns"
import { DAY_MS, formatDate, HOUR_MS, MINUTE_MS } from "@underpin/utils"

export const TABLE_TIME_WIDTH = figureColumn("8rem")

// Round down so an entry can't read "7 days ago" before it switches to a calendar date.
export function getTableTime(date: Date, now: number) {
  const start = date.getTime()
  const age = now - start
  if (age >= 7 * DAY_MS) return { label: formatDate(date), nextChange: undefined }
  if (age < MINUTE_MS) return { label: "Just now", nextChange: start + MINUTE_MS }

  const unit = age < HOUR_MS ? MINUTE_MS : age < DAY_MS ? HOUR_MS : DAY_MS
  const boundary = start + Math.floor(age / unit) * unit
  return { label: formatAgo(date, { now: new Date(boundary) }), nextChange: boundary + unit }
}
