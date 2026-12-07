import { describe, expect, test } from "bun:test"
import {
  fillUnsubscribeUrl,
  getUnsubscribeHeaders,
  getUnsubscribeUrl,
  hasUnsubscribePlaceholder,
} from "./unsubscribe-links"

const URL = "https://news.example.com/unsubscribe/abc.def"

describe("hasUnsubscribePlaceholder", () => {
  test("finds the placeholder with or without inner spaces, on every call", () => {
    expect(hasUnsubscribePlaceholder('<a href="{{unsubscribe_url}}">')).toBe(true)
    expect(hasUnsubscribePlaceholder("{{ unsubscribe_url }}")).toBe(true)
    expect(hasUnsubscribePlaceholder("{{ unsubscribe_url }}")).toBe(true)
  })

  test("ignores a body without it, another placeholder and no body", () => {
    expect(hasUnsubscribePlaceholder("Hello")).toBe(false)
    expect(hasUnsubscribePlaceholder("{{preferences_url}}")).toBe(false)
    expect(hasUnsubscribePlaceholder("{unsubscribe_url}")).toBe(false)
    expect(hasUnsubscribePlaceholder(undefined)).toBe(false)
    expect(hasUnsubscribePlaceholder(null)).toBe(false)
  })
})

describe("fillUnsubscribeUrl", () => {
  test("replaces every placeholder and leaves the rest of the body", () => {
    const body = '<a href="{{unsubscribe_url}}">Unsubscribe</a> or {{ unsubscribe_url }}'

    expect(fillUnsubscribeUrl(body, URL)).toBe(`<a href="${URL}">Unsubscribe</a> or ${URL}`)
  })
})

describe("getUnsubscribeHeaders", () => {
  test("offers the HTTPS link and RFC 8058 one-click", () => {
    expect(getUnsubscribeHeaders(getUnsubscribeUrl("news.example.com", "abc.def"))).toEqual({
      "List-Unsubscribe": `<${URL}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    })
  })
})
