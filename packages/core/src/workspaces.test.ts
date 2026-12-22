import { describe, expect, test } from "bun:test"
import {
  formatWorkspaceSlug,
  getWorkspaceBranding,
  isAccentColor,
  isFontFamily,
  isHttpsUrl,
  isPublicDomain,
  isWorkspaceSlug,
  readWorkspaceBranding,
} from "./workspaces"

describe("isWorkspaceSlug", () => {
  test("accepts lowercase words joined by single hyphens", () => {
    expect(isWorkspaceSlug("acme")).toBe(true)
    expect(isWorkspaceSlug("euro-alternative-2")).toBe(true)
  })

  test("rejects uppercase, spaces and stray hyphens", () => {
    expect(isWorkspaceSlug("Acme")).toBe(false)
    expect(isWorkspaceSlug("open alternative")).toBe(false)
    expect(isWorkspaceSlug("-open")).toBe(false)
    expect(isWorkspaceSlug("open-")).toBe(false)
    expect(isWorkspaceSlug("open--alternative")).toBe(false)
  })

  test("rejects a slug shorter than 2 or longer than 48 characters", () => {
    expect(isWorkspaceSlug("a")).toBe(false)
    expect(isWorkspaceSlug("a".repeat(48))).toBe(true)
    expect(isWorkspaceSlug("a".repeat(49))).toBe(false)
  })

  test("rejects a slug the app and the API keep for their own paths", () => {
    for (const slug of [
      "login",
      "register",
      "api",
      "rpc",
      "healthz",
      "metrics",
      "v1",
      "mcp",
      "confirm",
      "unsubscribe",
      "preferences",
    ]) {
      expect(isWorkspaceSlug(slug)).toBe(false)
    }
    expect(isWorkspaceSlug("api-docs")).toBe(true)
    expect(isWorkspaceSlug("apify")).toBe(true)
  })
})

describe("formatWorkspaceSlug", () => {
  test.each([
    ["Acme", "acme"],
    ["  Dev Suite, Inc.  ", "dev-suite-inc"],
    ["Café Zürich", "cafe-zuerich"],
    ["!!!", ""],
  ])("formats %p as %p", (name, slug) => {
    expect(formatWorkspaceSlug(name)).toBe(slug)
  })

  test("cuts a long name to 48 characters without a trailing hyphen", () => {
    const slug = formatWorkspaceSlug(`${"a".repeat(47)} b`)

    expect(slug).toBe("a".repeat(47))
    expect(isWorkspaceSlug(slug)).toBe(true)
  })
})

describe("isAccentColor", () => {
  test("accepts a short and a long hex color in either case", () => {
    expect(isAccentColor("#fff")).toBe(true)
    expect(isAccentColor("#0F766E")).toBe(true)
  })

  test("rejects a named color, a missing hash and a CSS expression", () => {
    expect(isAccentColor("teal")).toBe(false)
    expect(isAccentColor("0f766e")).toBe(false)
    expect(isAccentColor("#0f766e;background:url(x)")).toBe(false)
  })
})

describe("isHttpsUrl", () => {
  test("accepts an HTTPS URL only", () => {
    expect(isHttpsUrl("https://example.com/logo.png")).toBe(true)
    expect(isHttpsUrl("http://example.com/logo.png")).toBe(false)
    expect(isHttpsUrl("javascript:alert(1)")).toBe(false)
    expect(isHttpsUrl("logo.png")).toBe(false)
  })
})

describe("readWorkspaceBranding", () => {
  test("keeps every valid field, trimmed", () => {
    expect(
      readWorkspaceBranding({
        name: " Acme ",
        logoUrl: "https://example.com/logo.png",
        logoHeight: 24,
        siteUrl: "https://example.com",
        accentColor: "#0f766e",
        textColor: "#1c1917",
        headingColor: "#0c0a09",
        buttonColor: "#111827",
        buttonTextColor: "#fff",
        backgroundColor: "#fefce8",
        fontFamily: " 'Example Sans', Helvetica, sans-serif ",
        footerAddress: "1 Example Street, 00-001 Warsaw",
      }),
    ).toEqual({
      name: "Acme",
      logoUrl: "https://example.com/logo.png",
      logoHeight: 24,
      siteUrl: "https://example.com",
      accentColor: "#0f766e",
      textColor: "#1c1917",
      headingColor: "#0c0a09",
      buttonColor: "#111827",
      buttonTextColor: "#fff",
      backgroundColor: "#fefce8",
      fontFamily: "'Example Sans', Helvetica, sans-serif",
      footerAddress: "1 Example Street, 00-001 Warsaw",
    })
  })

  test("drops an invalid, empty or mistyped field and keeps the rest", () => {
    expect(
      readWorkspaceBranding({
        name: "",
        logoUrl: "http://example.com/logo.png",
        logoHeight: 12.5,
        siteUrl: "javascript:alert(1)",
        accentColor: "red",
        buttonColor: "#12345",
        fontFamily: "Inter; color: red",
        footerAddress: 42,
      }),
    ).toEqual({})
  })

  test("drops a field longer than the API accepts", () => {
    expect(
      readWorkspaceBranding({
        name: "n".repeat(101),
        logoUrl: `https://example.com/${"a".repeat(2048)}`,
        footerAddress: "a".repeat(501),
      }),
    ).toEqual({})
  })

  test("reads anything but an object as no branding", () => {
    expect(readWorkspaceBranding(null)).toEqual({})
    expect(readWorkspaceBranding("brand")).toEqual({})
    expect(readWorkspaceBranding(["#fff"])).toEqual({})
  })
})

describe("isFontFamily", () => {
  test("accepts a stack of plain and single-quoted names", () => {
    expect(isFontFamily("'Example Sans', Helvetica, Arial, sans-serif")).toBe(true)
    expect(isFontFamily("system-ui")).toBe(true)
  })

  test("rejects an unclosed quote, a line break and anything that ends the declaration", () => {
    expect(isFontFamily("'Example Sans, sans-serif")).toBe(false)
    expect(isFontFamily("'Example\nSans', sans-serif")).toBe(false)
    expect(isFontFamily('"Example Sans", sans-serif')).toBe(false)
    expect(isFontFamily("Inter; color: red")).toBe(false)
    expect(isFontFamily("url(https://example.com/font)")).toBe(false)
    expect(isFontFamily("")).toBe(false)
  })
})

describe("getWorkspaceBranding", () => {
  test("keeps the name the branding sets", () => {
    expect(
      getWorkspaceBranding({
        name: "Acme",
        branding: { name: "Acme Weekly", accentColor: "#0f766e" },
      }),
    ).toEqual({ name: "Acme Weekly", accentColor: "#0f766e" })
  })

  test("falls back to the workspace's name", () => {
    expect(
      getWorkspaceBranding({ name: "Acme", branding: { logoUrl: "https://acme.test/logo.png" } }),
    ).toEqual({
      name: "Acme",
      logoUrl: "https://acme.test/logo.png",
    })
    expect(getWorkspaceBranding({ name: "Acme", branding: null })).toEqual({ name: "Acme" })
  })
})

describe("isPublicDomain", () => {
  test("accepts a lowercase host name with two or more labels", () => {
    expect(isPublicDomain("news.example.com")).toBe(true)
    expect(isPublicDomain("example.co")).toBe(true)
    expect(isPublicDomain("mail-1.news.example.com")).toBe(true)
    expect(isPublicDomain("news.localhost")).toBe(true)
  })

  test("rejects a URL, a port, a path or a trailing dot", () => {
    expect(isPublicDomain("https://news.example.com")).toBe(false)
    expect(isPublicDomain("news.example.com:443")).toBe(false)
    expect(isPublicDomain("news.example.com/page")).toBe(false)
    expect(isPublicDomain("news.example.com.")).toBe(false)
  })

  test("rejects an IP address", () => {
    expect(isPublicDomain("127.0.0.1")).toBe(false)
    expect(isPublicDomain("203.0.113.10")).toBe(false)
    expect(isPublicDomain("::1")).toBe(false)
    expect(isPublicDomain("[2001:db8::1]")).toBe(false)
  })

  test("rejects a name under localhost when a deployed stage asks", () => {
    expect(isPublicDomain("news.localhost", { allowLocalhost: false })).toBe(false)
    expect(isPublicDomain("news.example.com", { allowLocalhost: false })).toBe(true)
    expect(isPublicDomain("localhost.example.com", { allowLocalhost: false })).toBe(true)
  })

  test("rejects a single label, uppercase, stray hyphens and empty labels", () => {
    expect(isPublicDomain("localhost")).toBe(false)
    expect(isPublicDomain("News.example.com")).toBe(false)
    expect(isPublicDomain("-news.example.com")).toBe(false)
    expect(isPublicDomain("news-.example.com")).toBe(false)
    expect(isPublicDomain("news..example.com")).toBe(false)
  })

  test("rejects a label over 63 characters and a name over 253", () => {
    expect(isPublicDomain(`${"a".repeat(63)}.com`)).toBe(true)
    expect(isPublicDomain(`${"a".repeat(64)}.com`)).toBe(false)
    expect(isPublicDomain(`${"a.".repeat(127)}com`)).toBe(false)
  })
})
