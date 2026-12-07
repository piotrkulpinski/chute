import { describe, expect, test } from "bun:test"
import { formatRecipient, formatSender } from "~/lib/mailboxes"

describe("formatRecipient", () => {
  test("shows the recipient's decoded name before the address", () => {
    expect(formatRecipient({ to: "a@b.co", toName: "=?UTF-8?B?6JKL5bCP5piO?=" })).toBe(
      "蒋小明 <a@b.co>",
    )
  })

  test("shows a recipient without a name as the address alone", () => {
    expect(formatRecipient({ to: "a@b.co", toName: null })).toBe("a@b.co")
  })
})

describe("formatSender", () => {
  test("decodes the sender's display name", () => {
    expect(formatSender("=?UTF-8?Q?Andr=C3=A9?= <hello@example.com>")).toBe(
      "André <hello@example.com>",
    )
  })

  test("leaves a value that is no mailbox as stored", () => {
    expect(formatSender("not a mailbox")).toBe("not a mailbox")
  })
})
