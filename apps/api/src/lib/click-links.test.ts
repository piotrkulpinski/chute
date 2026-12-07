import { describe, expect, test } from "bun:test"
import { createLinkTracker, fillClickUrls } from "./click-links"
import { verifyClickToken } from "./link-tokens"

const SECRET = "a".repeat(64)

describe("createLinkTracker", () => {
  test("numbers each URL the first time it is seen, and the same URL twice shares a number", () => {
    const tracker = createLinkTracker()

    expect(tracker.trackLink("https://example.com/a")).toBe("{{click:0}}")
    expect(tracker.trackLink("https://example.com/b")).toBe("{{click:1}}")
    expect(tracker.trackLink("https://example.com/a")).toBe("{{click:0}}")
    expect(tracker.links).toEqual(["https://example.com/a", "https://example.com/b"])
  })

  test("keeps the numbers an earlier cohort gave and appends a new link after them", () => {
    const tracker = createLinkTracker(["https://example.com/a", "https://example.com/b"])

    expect(tracker.trackLink("https://example.com/c")).toBe("{{click:2}}")
    expect(tracker.trackLink("https://example.com/b")).toBe("{{click:1}}")
    expect(tracker.links).toHaveLength(3)
  })
})

describe("fillClickUrls", () => {
  test("fills each placeholder with a redirect whose token names the copy and the link", () => {
    const body = '<a href="{{click:0}}">A</a> <a href="{{click:1}}">B</a>'
    const filled = fillClickUrls(body, "msg_1", {
      domain: "news.example.com",
      secret: SECRET,
      count: 2,
    })
    const tokens = [...filled.matchAll(/https:\/\/news\.example\.com\/click\/([^"]+)/g)].map(
      match => match[1] ?? "",
    )

    expect(tokens.map(token => verifyClickToken(SECRET, token))).toEqual([
      { messageId: "msg_1", linkIndex: 0 },
      { messageId: "msg_1", linkIndex: 1 },
    ])
  })
})
