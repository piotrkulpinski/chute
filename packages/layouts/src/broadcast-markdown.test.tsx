import { describe, expect, test } from "bun:test"
import { type BroadcastTheme, renderMarkdownHtml, renderMarkdownText } from "./broadcast-markdown"

const THEME: BroadcastTheme = {
  fontFamily: "sans-serif",
  textColor: "#111111",
  mutedColor: "#666666",
  headingColor: "#000000",
  linkColor: "#a64626",
  borderColor: "#eeeeee",
  buttonColor: "#000000",
  buttonTextColor: "#ffffff",
}

describe("renderMarkdownHtml", () => {
  test("shows raw HTML as text, including text Marked flags as escaped", () => {
    for (const markdown of [
      "<script>alert(1)</script>",
      "<kbd><img/src=x/onerror=alert(1)>",
      "a <img src=x onerror=alert(1)> b",
      "&#60;img src=x onerror=alert(1)&#62;",
    ]) {
      const html = renderMarkdownHtml(markdown, THEME)

      expect(html).not.toContain("<img")
      expect(html).not.toContain("<script")
      expect(html).not.toContain("<kbd")
    }
  })

  test("keeps only safe link and image URLs", () => {
    const html = renderMarkdownHtml(
      "[ok](https://example.com) [bad](javascript:alert(1)) ![a](http://example.com/a.png)",
      THEME,
    )

    expect(html).toContain('href="https://example.com"')
    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("<img")
  })

  test("styles a table inline and escapes its cells", () => {
    const html = renderMarkdownHtml(
      "| Tool | Kind |\n| --- | --- |\n| <b>x</b> | Analytics |",
      THEME,
    )

    expect(html).toContain('<table style="border-collapse:collapse')
    expect(html).toContain('<th style="border:1px solid #eeeeee')
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;")
  })

  test("reads a character reference once", () => {
    expect(renderMarkdownHtml("Tom &amp; Jerry", THEME)).toContain("Tom &amp; Jerry")
  })
})

describe("renderMarkdownText", () => {
  test("writes each link's URL after its words and drops an unsafe one", () => {
    expect(
      renderMarkdownText("Read [the post](https://example.com) or [this](javascript:x)."),
    ).toBe("Read the post (https://example.com) or this.")
  })

  test("writes a table as one line per row with its cells between bars", () => {
    expect(
      renderMarkdownText("| Tool | Kind |\n| --- | --- |\n| **Plausible** | Analytics |"),
    ).toBe("Tool | Kind\nPlausible | Analytics")
  })
})
