import { describe, expect, test } from "bun:test"
import { render } from "@react-email/components"
import { DefaultLayout } from "./default-layout"

describe("DefaultLayout", () => {
  test("renders its content into an HTML document", async () => {
    const html = await render(<DefaultLayout>Hello from Chute</DefaultLayout>)

    expect(html).toStartWith("<!DOCTYPE html")
    expect(html).toContain("Hello from Chute")
  })

  test("renders the preheader when one is given", async () => {
    const html = await render(<DefaultLayout preview="Your weekly issue">Body</DefaultLayout>)

    expect(html).toContain("Your weekly issue")
  })
})

describe("DefaultLayout with branding", () => {
  test("shows the name when there is no logo, and the footer address", async () => {
    const html = await render(
      <DefaultLayout branding={{ name: "Example News", footerAddress: "1 Example Street, Warsaw" }}>
        Body
      </DefaultLayout>,
    )

    expect(html).toContain("Example News")
    expect(html).toContain("1 Example Street, Warsaw")
    expect(html).not.toContain("<img")
  })

  test("shows the logo with the name as its alt text", async () => {
    const html = await render(
      <DefaultLayout branding={{ name: "Example News", logoUrl: "https://example.com/logo.png" }}>
        Body
      </DefaultLayout>,
    )

    expect(html).toContain('src="https://example.com/logo.png"')
    expect(html).toContain('alt="Example News"')
  })

  test("links the logo to the site and sizes it by the branding's height", async () => {
    const html = await render(
      <DefaultLayout
        branding={{
          name: "Example News",
          logoUrl: "https://example.com/logo.png",
          logoHeight: 20,
          siteUrl: "https://example.com",
        }}
      >
        Body
      </DefaultLayout>,
    )

    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('height="20"')
  })

  test("keeps the linked name in the heading color when the branding sets none", async () => {
    const html = await render(
      <DefaultLayout branding={{ name: "Example News", siteUrl: "https://example.com" }}>
        Body
      </DefaultLayout>,
    )

    expect(html).toMatch(/href="https:\/\/example.com" style="color:#18181b/)
  })

  test("shows the footer note in place of the name", async () => {
    const html = await render(
      <DefaultLayout branding={{ name: "Example News" }} footerNote="Why you get this">
        Body
      </DefaultLayout>,
    )

    expect(html).toContain("Why you get this")
  })
})
