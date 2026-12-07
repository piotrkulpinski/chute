import { describe, expect, test } from "bun:test"
import {
  formatRejectReason,
  isDomainListed,
  parseBlockValue,
  REJECT_REASONS,
} from "./address-checks"

describe("isDomainListed", () => {
  test("covers the listed domain and its subdomains, not a lookalike", () => {
    const listed = new Set(["example.com"])

    expect(isDomainListed("example.com", listed)).toBe(true)
    expect(isDomainListed("a.mail.example.com", listed)).toBe(true)
    expect(isDomainListed("otherexample.com", listed)).toBe(false)
  })
})

describe("parseBlockValue", () => {
  test("normalizes an address or a domain of its kind", () => {
    expect(parseBlockValue("address", " Jane@Example.com")).toBe("jane@example.com")
    expect(parseBlockValue("domain", "Example.COM ")).toBe("example.com")
  })

  test("refuses a value that misses its kind", () => {
    expect(parseBlockValue("address", "example.com")).toBeUndefined()
    expect(parseBlockValue("domain", "jane@example.com")).toBeUndefined()
    expect(parseBlockValue("domain", "com")).toBeUndefined()
  })
})

describe("formatRejectReason", () => {
  test("has a sentence for every reason", () => {
    for (const reason of REJECT_REASONS) expect(formatRejectReason(reason)).toEndWith(".")
  })
})
