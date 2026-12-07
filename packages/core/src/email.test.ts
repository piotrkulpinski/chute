import { describe, expect, test } from "bun:test"
import {
  findMailboxDomain,
  formatDisplayName,
  formatMailbox,
  hasControlCharacter,
  findEmailDomain,
  isDomainName,
  isEmailAddress,
  isMailbox,
  normalizeEmail,
  parseMailbox,
} from "./email"

describe("normalizeEmail", () => {
  test("lowercases the address", () => {
    expect(normalizeEmail("Jane@Example.COM")).toBe("jane@example.com")
  })

  test("trims surrounding whitespace", () => {
    expect(normalizeEmail("  jane@example.com\n")).toBe("jane@example.com")
  })

  test("leaves a normalized address unchanged", () => {
    expect(normalizeEmail("jane@example.com")).toBe("jane@example.com")
  })
})

describe("isEmailAddress", () => {
  test("accepts a bare address", () => {
    expect(isEmailAddress("jane@example.com")).toBe(true)
  })

  test("refuses dots out of place, a label that starts or ends with a hyphen, and a numeric top-level label", () => {
    expect(isEmailAddress("jane..doe@example.com")).toBe(false)
    expect(isEmailAddress(".jane@example.com")).toBe(false)
    expect(isEmailAddress("jane.@example.com")).toBe(false)
    expect(isEmailAddress("jane@-example.com")).toBe(false)
    expect(isEmailAddress("jane@example-.com")).toBe(false)
    expect(isEmailAddress("jane@10.0.0.1")).toBe(false)
  })

  test("keeps to RFC 5321's length limits", () => {
    expect(isEmailAddress(`${"a".repeat(64)}@example.com`)).toBe(true)
    expect(isEmailAddress(`${"a".repeat(65)}@example.com`)).toBe(false)
    expect(
      isEmailAddress(
        `jane@${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}.com`,
      ),
    ).toBe(false)
  })

  test("accepts tags, subdomains and an apostrophe", () => {
    expect(isEmailAddress("jane+news@mail.example.co.uk")).toBe(true)
    expect(isEmailAddress("o'brien@example.com")).toBe(true)
  })

  test("refuses an address with a display name, or no domain", () => {
    expect(isEmailAddress("Jane <jane@example.com>")).toBe(false)
    expect(isEmailAddress("jane@example")).toBe(false)
    expect(isEmailAddress("jane")).toBe(false)
  })
})

describe("isMailbox", () => {
  test("accepts a bare address", () => {
    expect(isMailbox("hello@example.com")).toBe(true)
  })

  test("accepts an address with a display name", () => {
    expect(isMailbox("Example <hello@example.com>")).toBe(true)
    expect(isMailbox('"Example, Inc." <hello@example.com>')).toBe(true)
  })

  test("refuses a value without an address", () => {
    expect(isMailbox("Example")).toBe(false)
    expect(isMailbox("hello@example")).toBe(false)
    expect(isMailbox("Example <>")).toBe(false)
    expect(isMailbox("")).toBe(false)
  })

  test("accepts the usual sender forms", () => {
    expect(isMailbox("hello+news@mail.example.com")).toBe(true)
    expect(isMailbox("Example Inc. <hello@example.com>")).toBe(true)
    expect(isMailbox("Zażółć <hello@example.com>")).toBe(true)
    expect(isMailbox('"Example \\"Labs\\"" <hello@example.com>')).toBe(true)
    expect(isMailbox("<hello@example.com>")).toBe(true)
  })

  test("refuses a value that names a second mailbox", () => {
    const values = [
      "a@evil.example, Name <x@example.com>",
      "Name <a@evil.example>, <x@example.com>",
      "a@evil.example <x@example.com>",
      "Example, Inc. <x@example.com>",
      "Group: a@evil.example; <x@example.com>",
      "a@evil.example,x@example.com",
      '"Unclosed <x@example.com>',
    ]

    for (const value of values) expect(isMailbox(value)).toBe(false)
  })

  test("refuses a value with a line break, which could add a header", () => {
    expect(isMailbox("Example <hello@example.com>\r\nBcc: victim@example.com")).toBe(false)
    expect(isMailbox("Exa\nmple <hello@example.com>")).toBe(false)
  })

  test("refuses an address with spaces or a stray bracket", () => {
    expect(isMailbox("hello @example.com")).toBe(false)
    expect(isMailbox("Example <hello@example.com")).toBe(false)
  })
})

describe("isDomainName", () => {
  test("accepts a domain of two or more labels", () => {
    expect(isDomainName("example.com")).toBe(true)
    expect(isDomainName("mail.example.co.uk")).toBe(true)
  })

  test("refuses a single label, an address or a malformed label", () => {
    expect(isDomainName("com")).toBe(false)
    expect(isDomainName("jane@example.com")).toBe(false)
    expect(isDomainName("-example.com")).toBe(false)
  })
})

describe("findEmailDomain", () => {
  test("returns the lowercased domain after the last `@`", () => {
    expect(findEmailDomain("Jane@Example.COM")).toBe("example.com")
  })

  test("returns undefined for a value without a domain", () => {
    expect(findEmailDomain("jane")).toBeUndefined()
    expect(findEmailDomain("jane@")).toBeUndefined()
  })
})

describe("hasControlCharacter", () => {
  test("finds a line break, a tab or a null byte", () => {
    expect(hasControlCharacter("Hello\r\nBcc: x")).toBe(true)
    expect(hasControlCharacter("Hello\tthere")).toBe(true)
    expect(hasControlCharacter("Hello\u0000")).toBe(true)
  })

  test("passes plain text, accents included", () => {
    expect(hasControlCharacter("Zażółć gęślą jaźń")).toBe(false)
  })
})

describe("findMailboxDomain", () => {
  test("returns the lowercased domain of a bare or named address", () => {
    expect(findMailboxDomain("hello@Example.com")).toBe("example.com")
    expect(findMailboxDomain("Example <hello@mail.example.com>")).toBe("mail.example.com")
  })

  test("returns undefined for a value that is no mailbox", () => {
    expect(findMailboxDomain("Example")).toBeUndefined()
    expect(findMailboxDomain("a@evil.example, Name <x@example.com>")).toBeUndefined()
  })
})

describe("parseMailbox", () => {
  test("splits a mailbox into its address and display name", () => {
    expect(parseMailbox("Example <hello@example.com>")).toEqual({
      address: "hello@example.com",
      name: "Example",
    })
  })

  test("keeps an encoded name and the address's case as sent", () => {
    expect(parseMailbox(" =?UTF-8?B?6JKL5bCP5piO?= <A@B.co> ")).toEqual({
      address: "A@B.co",
      name: "=?UTF-8?B?6JKL5bCP5piO?=",
    })
  })

  test("keeps a quoted name with its quotes", () => {
    expect(parseMailbox('"Example, Inc." <hello@example.com>')).toEqual({
      address: "hello@example.com",
      name: '"Example, Inc."',
    })
  })

  test("returns a bare address without a name", () => {
    expect(parseMailbox("hello@example.com")).toEqual({ address: "hello@example.com" })
    expect(parseMailbox("<hello@example.com>")).toEqual({ address: "hello@example.com" })
  })

  test("returns nothing for a value that is no single mailbox", () => {
    expect(parseMailbox("Example")).toBeUndefined()
    expect(parseMailbox("a@evil.example, Name <x@own.example>")).toBeUndefined()
    expect(parseMailbox("Example <hello@example.com>\nBcc: x@example.com")).toBeUndefined()
  })
})

describe("formatDisplayName", () => {
  test("decodes a base64 encoded word", () => {
    expect(formatDisplayName("=?UTF-8?B?6JKL5bCP5piO?=")).toBe("蒋小明")
  })

  test("joins adjacent encoded words without the space between them", () => {
    expect(formatDisplayName("=?UTF-8?B?RW1tYW51ZWwgUGV0aXQ=?= =?UTF-8?B?LUZyw6hyZQ==?=")).toBe(
      "Emmanuel Petit-Frère",
    )
  })

  test("decodes a quoted-printable encoded word and other charsets", () => {
    expect(formatDisplayName("=?utf-8?q?Andr=C3=A9_Marie?=")).toBe("André Marie")
    expect(formatDisplayName("=?ISO-8859-1?Q?Andr=E9?=")).toBe("André")
  })

  test("keeps the text around encoded words", () => {
    expect(formatDisplayName("Team =?UTF-8?B?6JKL?= Support")).toBe("Team 蒋 Support")
  })

  test("removes the quotes and escapes of a quoted name", () => {
    expect(formatDisplayName('"Example, \\"Inc.\\""')).toBe('Example, "Inc."')
  })

  test("keeps a word that does not decode as sent", () => {
    expect(formatDisplayName("=?utf-8?b?6jkl5bcp5pio?=")).toBe("=?utf-8?b?6jkl5bcp5pio?=")
    expect(formatDisplayName("=?x-unknown?B?6JKL?=")).toBe("=?x-unknown?B?6JKL?=")
  })

  test("keeps the space next to a word that does not decode", () => {
    expect(formatDisplayName("=?UTF-8?B?6JKL?= =?x-unknown?B?6JKL?=")).toBe(
      "蒋 =?x-unknown?B?6JKL?=",
    )
  })

  test("removes control and bidirectional characters a decoded name carries", () => {
    expect(formatDisplayName("=?UTF-8?B?4oCuZXZpbA==?=")).toBe("evil")
    expect(formatDisplayName("=?UTF-8?Q?Jane=0ADoe?=")).toBe("JaneDoe")
  })

  test("leaves a plain name unchanged", () => {
    expect(formatDisplayName("Jane Doe")).toBe("Jane Doe")
  })
})

describe("formatMailbox", () => {
  test("shows the decoded name before the address", () => {
    expect(formatMailbox("a@b.co", "=?UTF-8?B?6JKL5bCP5piO?=")).toBe("蒋小明 <a@b.co>")
  })

  test("shows the address alone without a name", () => {
    expect(formatMailbox("a@b.co")).toBe("a@b.co")
    expect(formatMailbox("a@b.co", null)).toBe("a@b.co")
    expect(formatMailbox("a@b.co", '""')).toBe("a@b.co")
  })
})
