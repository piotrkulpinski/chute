import { describe, expect, test } from "bun:test"
import { isSubscribed, isTopicKey } from "./topics"

describe("isSubscribed", () => {
  test("refuses an opt-in topic to a contact without a row", () => {
    expect(isSubscribed({ defaultSubscribed: false })).toBe(false)
    expect(isSubscribed({ defaultSubscribed: false, contactStatus: "active" })).toBe(false)
  })

  test("refuses a default-on topic to a contact who unsubscribed from it", () => {
    expect(isSubscribed({ defaultSubscribed: true, status: "unsubscribed" })).toBe(false)
  })

  test("refuses any topic to a contact who complained, whatever the row says", () => {
    expect(
      isSubscribed({ defaultSubscribed: true, status: "subscribed", contactStatus: "complained" }),
    ).toBe(false)
    expect(isSubscribed({ defaultSubscribed: true, contactStatus: "complained" })).toBe(false)
  })

  test("refuses any topic to a contact who unsubscribed from everything", () => {
    expect(
      isSubscribed({
        defaultSubscribed: false,
        status: "subscribed",
        contactStatus: "unsubscribed",
      }),
    ).toBe(false)
  })

  test("treats a default-on topic as subscribed when no row exists", () => {
    expect(isSubscribed({ defaultSubscribed: true })).toBe(true)
    expect(isSubscribed({ defaultSubscribed: true, contactStatus: "active" })).toBe(true)
  })

  test("follows the row on an opt-in topic", () => {
    expect(isSubscribed({ defaultSubscribed: false, status: "subscribed" })).toBe(true)
  })

  test("leaves a bounced contact to the suppression list", () => {
    expect(isSubscribed({ defaultSubscribed: true, contactStatus: "bounced" })).toBe(true)
  })
})

describe("isTopicKey", () => {
  test("accepts lowercase words joined by hyphens or underscores", () => {
    expect(isTopicKey("newsletter")).toBe(true)
    expect(isTopicKey("comment-replies")).toBe(true)
    expect(isTopicKey("weekly_report2")).toBe(true)
  })

  test("refuses capitals, spaces, a leading digit and doubled or trailing joiners", () => {
    expect(isTopicKey("Newsletter")).toBe(false)
    expect(isTopicKey("weekly report")).toBe(false)
    expect(isTopicKey("2fa")).toBe(false)
    expect(isTopicKey("a--b")).toBe(false)
    expect(isTopicKey("news-")).toBe(false)
    expect(isTopicKey("")).toBe(false)
  })

  test("refuses a key over 64 characters", () => {
    expect(isTopicKey("a".repeat(64))).toBe(true)
    expect(isTopicKey("a".repeat(65))).toBe(false)
  })
})
