import { describe, expect, test } from "bun:test"
import { DAY_MS, formatDate, HOUR_MS, MINUTE_MS } from "@underpin/utils"
import { getTableTime } from "~/lib/table-time"

const DATE = new Date("2026-03-26T12:15:32.500Z")

describe("getTableTime", () => {
  test.each([
    [MINUTE_MS - 1, "Just now", MINUTE_MS],
    [MINUTE_MS, "1 minute ago", 2 * MINUTE_MS],
    [HOUR_MS - 1, "59 minutes ago", HOUR_MS],
    [HOUR_MS, "1 hour ago", 2 * HOUR_MS],
    [DAY_MS - 1, "23 hours ago", DAY_MS],
    [DAY_MS, "1 day ago", 2 * DAY_MS],
    [7 * DAY_MS - 1, "6 days ago", 7 * DAY_MS],
  ] as const)("shows completed units at %i ms", (age, label, nextChange) => {
    expect(getTableTime(DATE, DATE.getTime() + age)).toEqual({
      label,
      nextChange: DATE.getTime() + nextChange,
    })
  })

  test("switches to a fixed calendar date at seven days", () => {
    expect(getTableTime(DATE, DATE.getTime() + 7 * DAY_MS)).toEqual({
      label: formatDate(DATE),
      nextChange: undefined,
    })
  })
})
