import { describe, expect, test } from "bun:test"
import { getStatusesBefore } from "./message-status"

describe("getStatusesBefore", () => {
  test("lists every earlier status an event may replace", () => {
    expect(getStatusesBefore("delivered")).toEqual(["queued", "sent"])
    expect(getStatusesBefore("bounced")).toEqual(["queued", "sent", "delivered"])
    expect(getStatusesBefore("complained")).toEqual(["queued", "sent", "delivered", "bounced"])
  })

  test("lets a bounce or a complaint follow a delivery", () => {
    expect(getStatusesBefore("bounced")).toContain("delivered")
    expect(getStatusesBefore("complained")).toContain("delivered")
  })

  test("never moves a message backwards or repeats a status", () => {
    expect(getStatusesBefore("delivered")).not.toContain("bounced")
    expect(getStatusesBefore("delivered")).not.toContain("delivered")
    expect(getStatusesBefore("bounced")).not.toContain("complained")
  })

  test("leaves a message that never reached SES alone", () => {
    for (const next of ["delivered", "bounced", "complained"] as const) {
      expect(getStatusesBefore(next)).not.toContain("failed")
      expect(getStatusesBefore(next)).not.toContain("skipped")
    }
  })
})
