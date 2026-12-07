import { describe, expect, test } from "bun:test"
import { fillDays, getOverviewWindow } from "./overview"

const NOW = new Date("2026-11-10T15:30:00Z")

describe("getOverviewWindow", () => {
  test("covers the last days up to now, today included, from midnight UTC", () => {
    const window = getOverviewWindow(7, NOW)

    expect(window.since).toEqual(new Date("2026-11-04T00:00:00Z"))
    expect(window.until).toEqual(NOW)
    expect(window.days).toHaveLength(7)
    expect(window.days.at(-1)).toEqual(new Date("2026-11-10T00:00:00Z"))
  })
})

describe("fillDays", () => {
  test("gives every day of the window its counts, a day with no sends at zero", () => {
    const { days } = getOverviewWindow(7, NOW)
    const row = {
      stream: "transactional" as const,
      day: new Date("2026-11-08T00:00:00Z"),
      sends: 40,
      deliveries: 39,
      hardBounces: 1,
      complaints: 0,
    }

    const filled = fillDays(
      [row, { ...row, stream: "marketing", sends: 999 }],
      "transactional",
      days,
    )

    expect(filled).toHaveLength(7)
    expect(filled[4]).toEqual({
      day: row.day,
      sends: 40,
      deliveries: 39,
      hardBounces: 1,
      complaints: 0,
    })
    expect(filled[0]).toEqual({
      day: new Date("2026-11-04T00:00:00Z"),
      sends: 0,
      deliveries: 0,
      hardBounces: 0,
      complaints: 0,
    })
  })
})
