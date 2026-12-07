import { describe, expect, test } from "bun:test"
import { renderMessagePage } from "./views"

describe("renderMessagePage", () => {
  test("styles the page with button text and highlights readable on the workspace's accent", async () => {
    // `html` returns a `String` object, which `toContain` does not search.
    const page = String(
      await renderMessagePage({
        workspace: { name: "Example News", branding: { accentColor: "#fbbf24" } },
        title: "You’re subscribed",
        message: "Thanks for confirming your email address.",
      }),
    )

    expect(page).toContain("--accent: #fbbf24")
    expect(page).toContain("--on-accent: #111827")
    expect(page).toContain("--accent-text: #1f2937")
    expect(page).toContain("--accent-text: #fbbf24")
  })
})
