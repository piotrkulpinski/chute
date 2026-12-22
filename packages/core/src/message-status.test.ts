import { describe, expect, test } from "bun:test"
import { getStatusesBefore } from "./message-status"

describe("getStatusesBefore", () => {
  test("lists every earlier status an event may replace", () => {
    expect(getStatusesBefore("delivered")).toEqual(["queued", "sent"])
    expect(getStatusesBefore("bounced")).toEqual(["queued", "sent", "delivered"])
    expect(getStatusesBefore("complained")).toEqual(["queued", "sent", "delivered", "bounced"])
  })
})
