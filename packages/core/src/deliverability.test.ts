import { describe, expect, test } from "bun:test"
import {
  ALERT_MIN_SENDS,
  BROADCAST_SAFETY_STOP,
  findSafetyStopReason,
  formatRate,
  getRate,
  findRateLevel,
  getSesAccountStaleAt,
  isAlertRate,
  isHighRate,
  isResolvedRate,
  LEVEL_MIN_SENDS,
  RATE_THRESHOLDS,
  summarizeAccountCounts,
  summarizeCounts,
  sumCounts,
} from "./deliverability"

describe("getRate", () => {
  test("divides the count by the total", () => {
    expect(getRate(5, 100)).toBe(0.05)
    expect(getRate(1, 2000)).toBe(0.0005)
    expect(getRate(0, 40)).toBe(0)
  })

  test("is zero when nothing was sent", () => {
    expect(getRate(0, 0)).toBe(0)
    expect(getRate(3, 0)).toBe(0)
  })
})

describe("findRateLevel", () => {
  test("places a bounce rate against the 5% review and 10% pause lines", () => {
    expect(findRateLevel("bounce", 0, 10_000)).toBe("healthy")
    expect(findRateLevel("bounce", 0.0499, 10_000)).toBe("healthy")
    expect(findRateLevel("bounce", 0.05, 10_000)).toBe("review")
    expect(findRateLevel("bounce", 0.0999, 10_000)).toBe("review")
    expect(findRateLevel("bounce", 0.1, 10_000)).toBe("pause")
    expect(findRateLevel("bounce", 0.4, 10_000)).toBe("pause")
  })

  test("places a complaint rate against the 0.1% review and 0.5% pause lines", () => {
    expect(findRateLevel("complaint", 0.0009, 10_000)).toBe("healthy")
    expect(findRateLevel("complaint", 0.001, 10_000)).toBe("review")
    expect(findRateLevel("complaint", 0.0049, 10_000)).toBe("review")
    expect(findRateLevel("complaint", 0.005, 10_000)).toBe("pause")
  })

  test("gives no level until one event stays under the review line", () => {
    for (const metric of ["bounce", "complaint"] as const) {
      const sends = LEVEL_MIN_SENDS[metric]
      expect(findRateLevel(metric, 0.5, sends - 1)).toBeNull()
      expect(findRateLevel(metric, getRate(1, sends), sends)).toBe("healthy")
    }
  })

  test("keeps the alert line below the review line for both metrics", () => {
    for (const { alert, review, pause } of Object.values(RATE_THRESHOLDS)) {
      expect(alert).toBeLessThan(review)
      expect(review).toBeLessThan(pause)
    }
  })
})

describe("isAlertRate", () => {
  test("alerts once a rate passes 2% bounce or 0.05% complaint", () => {
    expect(isAlertRate("bounce", 0.021, 1000)).toBe(true)
    expect(isAlertRate("complaint", 0.0006, 10_000)).toBe(true)
  })

  test("stays quiet at or under the line", () => {
    expect(isAlertRate("bounce", 0.02, 1000)).toBe(false)
    expect(isAlertRate("bounce", 0.01, 1000)).toBe(false)
    expect(isAlertRate("complaint", 0.0005, 10_000)).toBe(false)
  })

  test("stays quiet below the minimum volume, whatever the rate", () => {
    expect(isAlertRate("bounce", 0.5, ALERT_MIN_SENDS - 1)).toBe(false)
    expect(isAlertRate("bounce", 0.5, ALERT_MIN_SENDS)).toBe(true)
  })
})

describe("isHighRate", () => {
  test("marks a rate past the alert line on few sends, once it has three events", () => {
    expect(isHighRate("bounce", 13, 67)).toBe(true)
    expect(isHighRate("bounce", 3, 10)).toBe(true)
    expect(isHighRate("bounce", 2, 10)).toBe(false)
    expect(isHighRate("complaint", 3, 5000)).toBe(true)
  })

  test("leaves a rate at or under the line alone", () => {
    expect(isHighRate("bounce", 20, 1000)).toBe(false)
    expect(isHighRate("complaint", 3, 6000)).toBe(false)
  })
})

describe("isResolvedRate", () => {
  test("resolves only at or under 80% of the alert line", () => {
    expect(isResolvedRate("bounce", 0.016, 1000)).toBe(true)
    expect(isResolvedRate("bounce", 0.017, 1000)).toBe(false)
    expect(isResolvedRate("complaint", 0.0004, 10_000)).toBe(true)
    expect(isResolvedRate("complaint", 0.00045, 10_000)).toBe(false)
  })

  test("never resolves below the minimum volume, whatever the rate", () => {
    expect(isResolvedRate("bounce", 0, ALERT_MIN_SENDS - 1)).toBe(false)
    expect(isResolvedRate("bounce", 0, ALERT_MIN_SENDS)).toBe(true)
  })
})

describe("sumCounts", () => {
  test("adds each figure across the buckets", () => {
    const day = { sends: 100, deliveries: 97, hardBounces: 2, complaints: 1 }
    expect(sumCounts([day, day, { ...day, sends: 50 }])).toEqual({
      sends: 250,
      deliveries: 291,
      hardBounces: 6,
      complaints: 3,
    })
  })

  test("is all zeros for no buckets", () => {
    expect(sumCounts([])).toEqual({ sends: 0, deliveries: 0, hardBounces: 0, complaints: 0 })
  })
})

describe("summarizeCounts", () => {
  test("gives each rate as a share of the sends", () => {
    expect(
      summarizeCounts({ sends: 1000, deliveries: 930, hardBounces: 60, complaints: 2 }),
    ).toEqual({
      sends: 1000,
      deliveries: 930,
      hardBounces: 60,
      complaints: 2,
      deliveryRate: 0.93,
      bounceRate: 0.06,
      complaintRate: 0.002,
    })
  })
})

describe("summarizeAccountCounts", () => {
  test("places each rate against AWS's lines", () => {
    expect(
      summarizeAccountCounts({ sends: 2000, deliveries: 1790, hardBounces: 200, complaints: 4 }),
    ).toMatchObject({
      bounceRate: 0.1,
      complaintRate: 0.002,
      bounceLevel: "pause",
      complaintLevel: "review",
    })
  })
})

describe("formatRate", () => {
  test("shows a rate as a percentage with up to two decimals", () => {
    expect(formatRate(0.05)).toBe("5%")
    expect(formatRate(0.0241)).toBe("2.41%")
    expect(formatRate(0.0005)).toBe("0.05%")
    expect(formatRate(0)).toBe("0%")
  })
})

describe("findSafetyStopReason", () => {
  const counts = { sends: 1000, deliveries: 980, hardBounces: 0, complaints: 0 }

  test("stops a hard bounce rate past 2%", () => {
    expect(findSafetyStopReason({ ...counts, hardBounces: 21 })).toBe(
      "Its hard bounce rate reached 2.1% (21 of 1,000 sent), past the safety stop at 2%.",
    )
  })

  test("stops a complaint rate past 0.05%", () => {
    expect(findSafetyStopReason({ ...counts, sends: 4000, complaints: 3 })).toContain(
      "complaint rate reached 0.08%",
    )
  })

  test("lets a rate exactly at its line go on", () => {
    expect(findSafetyStopReason({ ...counts, hardBounces: 20 })).toBeUndefined()
    expect(findSafetyStopReason({ ...counts, sends: 2000, complaints: 1 })).toBeUndefined()
  })

  test("waits for the minimum deliveries, whatever the rates", () => {
    const deliveries = BROADCAST_SAFETY_STOP.minDeliveries - 1
    expect(
      findSafetyStopReason({ sends: 600, deliveries, hardBounces: 100, complaints: 10 }),
    ).toBeUndefined()
    expect(
      findSafetyStopReason({
        sends: 600,
        deliveries: deliveries + 1,
        hardBounces: 100,
        complaints: 0,
      }),
    ).toContain("hard bounce rate")
  })
})

describe("getSesAccountStaleAt", () => {
  test("allows two missing reads before the snapshot goes stale", () => {
    const checkedAt = new Date("2026-12-16T12:00:00Z")
    expect(getSesAccountStaleAt(checkedAt)).toBe(Date.parse("2026-12-16T12:30:00Z"))
  })
})
