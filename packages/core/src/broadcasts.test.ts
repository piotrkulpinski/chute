import { describe, expect, test } from "bun:test"
import {
  getBroadcastBodyIssues,
  isBroadcastCancellable,
  isBroadcastEditable,
  parseBroadcastBody,
} from "./broadcasts"

describe("parseBroadcastBody", () => {
  test("splits Markdown runs from the blocks between them", () => {
    const body = [
      "# This week",
      "",
      "Three new tools.",
      '::tool[Plausible](https://example.com/plausible){description="Simple analytics" logo="https://example.com/p.png"}',
      '::image[A chart](https://example.com/chart.png){href="https://example.com"}',
      "More text.",
      "::button[Read the issue](https://example.com/issue)",
    ].join("\n")

    expect(parseBroadcastBody(body)).toEqual([
      { kind: "markdown", text: "# This week\n\nThree new tools." },
      {
        kind: "tool",
        name: "Plausible",
        url: "https://example.com/plausible",
        description: "Simple analytics",
        logoUrl: "https://example.com/p.png",
      },
      {
        kind: "image",
        alt: "A chart",
        url: "https://example.com/chart.png",
        href: "https://example.com",
      },
      { kind: "markdown", text: "More text." },
      { kind: "button", label: "Read the issue", url: "https://example.com/issue" },
    ])
  })

  test("reads a block line inside a fenced code block as code", () => {
    const body = ["```", "::button[Label](https://example.com)", "```"].join("\n")

    expect(parseBroadcastBody(body)).toEqual([{ kind: "markdown", text: body }])
    expect(getBroadcastBodyIssues(body)).toEqual([])
  })

  test("reads a block indented up to three spaces, and four as code", () => {
    const body = "  ::button[Go](https://example.com)\n\n    ::button[Code](https://example.com)"

    expect(parseBroadcastBody(body)).toEqual([
      { kind: "button", label: "Go", url: "https://example.com" },
      { kind: "markdown", text: "\n    ::button[Code](https://example.com)" },
    ])
    expect(getBroadcastBodyIssues("   ::button[](https://example.com)")).toEqual([
      { line: 1, message: "A button block needs text in its brackets." },
    ])
  })

  test("leaves out an empty attribute and an image without alt text keeps its URL", () => {
    expect(
      parseBroadcastBody(
        '::tool[Name](https://example.com){description=""}\n::image[](https://example.com/a.png)',
      ),
    ).toEqual([
      {
        kind: "tool",
        name: "Name",
        url: "https://example.com",
        description: undefined,
        logoUrl: undefined,
      },
      { kind: "image", alt: "", url: "https://example.com/a.png", href: undefined },
    ])
  })
})

describe("getBroadcastBodyIssues", () => {
  test("names the line and the problem of each broken block", () => {
    const body = [
      "Intro",
      "::video[Clip](https://example.com/clip)",
      "::button[Label](http://example.com)",
      "::button[](https://example.com)",
      '::tool[Name](https://example.com){color="red"}',
      "::button Label",
      "::image[Alt](https://example.com/a.png){href=https://example.com}",
    ].join("\n")

    expect(getBroadcastBodyIssues(body)).toEqual([
      { line: 2, message: 'There is no "video" block. Use button, image or tool.' },
      { line: 3, message: "Every URL in a block must start with https://." },
      { line: 4, message: "A button block needs text in its brackets." },
      { line: 5, message: 'A tool block takes no "color" attribute.' },
      { line: 6, message: "Write a block as ::kind[text](https://…) on a line of its own." },
      { line: 7, message: 'Write attributes as name="value", separated by spaces.' },
    ])
    expect(parseBroadcastBody(body)).toEqual([{ kind: "markdown", text: "Intro" }])
  })
})

describe("broadcast statuses", () => {
  test("a draft and a broadcast awaiting approval can change, and nothing after", () => {
    expect(isBroadcastEditable("draft")).toBe(true)
    expect(isBroadcastEditable("awaiting_approval")).toBe(true)
    expect(isBroadcastEditable("approved")).toBe(false)
    expect(isBroadcastEditable("scheduled")).toBe(false)
  })

  test("a broadcast that is sending or ended cannot be cancelled", () => {
    expect(isBroadcastCancellable("scheduled")).toBe(true)
    expect(isBroadcastCancellable("paused")).toBe(true)
    expect(isBroadcastCancellable("sending")).toBe(false)
    expect(isBroadcastCancellable("sent")).toBe(false)
    expect(isBroadcastCancellable("cancelled")).toBe(false)
  })
})
