import { describe, expect, test } from "bun:test"
import { renderBroadcastEmail } from "./broadcast-email"

const BODY = [
  "# This week",
  "",
  "Read [the post](https://example.com/post) <script>alert(1)</script>.",
  "::button[Browse the list](https://example.com/list)",
  '::tool[Plausible](https://example.com/plausible){description="Simple analytics" logo="https://example.com/p.png"}',
  '::image[A chart](https://example.com/chart.png){href="https://example.com/chart"}',
].join("\n")

const BRANDING = { name: "Example News", footerAddress: "1 Example St" }

describe("renderBroadcastEmail", () => {
  test("renders the Markdown and every block into both bodies", async () => {
    const email = await renderBroadcastEmail({
      layoutKey: null,
      branding: BRANDING,
      subject: "Issue 1",
      preheader: "Three new tools",
      body: BODY,
    })

    expect(email.subject).toBe("Issue 1")
    expect(email.html).toContain("Three new tools")
    expect(email.html).toContain('href="https://example.com/post"')
    expect(email.html).toContain("&lt;script&gt;")
    expect(email.html).not.toContain("<script>")
    expect(email.html).toContain('href="https://example.com/list"')
    expect(email.html).toContain('src="https://example.com/p.png"')
    expect(email.html).toContain('src="https://example.com/chart.png"')
    expect(email.text).toBe(
      [
        "This week",
        "Read the post (https://example.com/post) <script>alert(1)</script>.",
        "Browse the list: https://example.com/list",
        "Plausible\nSimple analytics\nhttps://example.com/plausible",
        "A chart: https://example.com/chart",
        "Example News\n1 Example St",
      ].join("\n\n"),
    )
  })

  test("adds the unsubscribe link to the footer of both bodies when given", async () => {
    const email = await renderBroadcastEmail({
      layoutKey: "default",
      branding: BRANDING,
      subject: "Issue 1",
      body: "Hello",
      unsubscribeUrl: "{{unsubscribe_url}}",
    })

    expect(email.html).toContain('href="{{unsubscribe_url}}"')
    expect(email.text).toEndWith("Unsubscribe: {{unsubscribe_url}}")
  })

  test("links the web version above the unsubscribe link in both bodies", async () => {
    for (const layoutKey of ["default", "openalternative"]) {
      const email = await renderBroadcastEmail({
        layoutKey,
        branding: BRANDING,
        subject: "Issue 1",
        body: "Hello",
        unsubscribeUrl: "{{unsubscribe_url}}",
        webVersionUrl: "https://news.example.com/view/token",
      })

      const webVersion = email.html.indexOf('href="https://news.example.com/view/token"')
      expect(webVersion).toBeGreaterThan(-1)
      expect(webVersion).toBeLessThan(email.html.indexOf('href="{{unsubscribe_url}}"'))
      expect(email.text).toEndWith(
        "View in your browser: https://news.example.com/view/token\nUnsubscribe: {{unsubscribe_url}}",
      )
    }
  })

  test("renders the OpenAlternative layout by its key, and the default for an unknown key", async () => {
    const options = { branding: BRANDING, subject: "Issue 1", body: "Hello" }
    const openAlternative = await renderBroadcastEmail({ ...options, layoutKey: "openalternative" })
    const unknown = await renderBroadcastEmail({ ...options, layoutKey: "missing" })

    expect(openAlternative.html).toContain("https://openalternative.co/logo.png")
    expect(openAlternative.html).toContain("subscribed to the Example News newsletter")
    expect(unknown.html).not.toContain("openalternative.co")
  })

  test("tracks every web link of the body and its blocks, and leaves mailto and the footer alone", async () => {
    const tracked: string[] = []
    const email = await renderBroadcastEmail({
      layoutKey: null,
      branding: BRANDING,
      subject: "Issue 1",
      body: `${BODY}\n\nWrite to [us](mailto:hi@example.com) or see https://example.com/bare.`,
      unsubscribeUrl: "https://news.example.com/unsubscribe/token",
      webVersionUrl: "https://news.example.com/view/token",
      trackLink: url => {
        tracked.push(url)
        return `https://track.example.com/${tracked.length}`
      },
    })

    for (const url of [
      "https://example.com/post",
      "https://example.com/list",
      "https://example.com/plausible",
      "https://example.com/chart",
      "https://example.com/bare",
    ]) {
      expect(tracked).toContain(url)
      expect(email.html).not.toContain(`href="${url}"`)
      expect(email.text).not.toContain(url)
    }
    expect(email.html).toContain('href="mailto:hi@example.com"')
    expect(email.html).toContain('href="https://news.example.com/unsubscribe/token"')
    expect(email.html).toContain('href="https://news.example.com/view/token"')
    expect(email.html).toContain('src="https://example.com/chart.png"')
    expect(email.text).toContain("https://track.example.com/")
  })
})
