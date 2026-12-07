import { describe, expect, test } from "bun:test"
import { createRateLimiter } from "./send-rate"

describe("createRateLimiter", () => {
  test("spaces sends evenly at the rate, sharing one pace across callers", async () => {
    const waits: number[] = []
    const limiter = createRateLimiter(async ms => void waits.push(ms))

    await Promise.all([limiter.wait(4), limiter.wait(4), limiter.wait(4)])

    // The first goes at once, then one every 250 ms, give or take the time the calls took.
    expect(waits).toHaveLength(2)
    expect(waits[0]).toBeGreaterThan(240)
    expect(waits[0]).toBeLessThanOrEqual(250)
    expect(waits[1]).toBeGreaterThan(490)
    expect(waits[1]).toBeLessThanOrEqual(500)
  })
})
