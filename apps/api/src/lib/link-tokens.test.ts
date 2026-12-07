import { describe, expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import {
  createClickToken,
  createConfirmToken,
  createPreferencesToken,
  createUnsubscribeToken,
  verifyClickToken,
  verifyConfirmToken,
  verifyPreferencesToken,
  verifyUnsubscribeToken,
} from "./link-tokens"

const SECRET = "a".repeat(64)

const TARGET = { consentId: "cons_abc", expiresAt: new Date("2026-12-10T12:00:00.000Z") }

const UNSUBSCRIBE = { contactId: "ct_abc", topicId: "tp_abc" }

const PREFERENCES = { contactId: "ct_abc" }

function encode(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString("base64url")
}

function signPayload(payload: string, secret = SECRET) {
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`
}

describe("verifyConfirmToken", () => {
  test("refuses a token signed with another secret", () => {
    const token = createConfirmToken("b".repeat(64), TARGET)

    expect(verifyConfirmToken(SECRET, token)).toBeUndefined()
  })

  test("refuses a token whose payload was changed after signing", () => {
    const [, signature] = createConfirmToken(SECRET, TARGET).split(".")
    const forged = `${encode([1, "confirm", "cons_other", 1796904000])}.${signature}`

    expect(verifyConfirmToken(SECRET, forged)).toBeUndefined()
  })

  test("refuses a changed signature, a missing part and an extra part", () => {
    const token = createConfirmToken(SECRET, TARGET)
    const [payload, signature = ""] = token.split(".")
    const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`

    expect(verifyConfirmToken(SECRET, `${payload}.${flipped}`)).toBeUndefined()
    expect(verifyConfirmToken(SECRET, `${payload}.`)).toBeUndefined()
    expect(verifyConfirmToken(SECRET, payload ?? "")).toBeUndefined()
    expect(verifyConfirmToken(SECRET, `${token}.extra`)).toBeUndefined()
    expect(verifyConfirmToken(SECRET, "")).toBeUndefined()
  })

  test("refuses a signed payload of another kind, version or shape", () => {
    const unsubscribe = signPayload(encode([1, "unsubscribe", "cons_abc", 1796904000]))
    const nextVersion = signPayload(encode([2, "confirm", "cons_abc", 1796904000]))
    const textExpiry = signPayload(encode([1, "confirm", "cons_abc", "tomorrow"]))
    const notJson = signPayload(Buffer.from("not json").toString("base64url"))

    for (const token of [unsubscribe, nextVersion, textExpiry, notJson]) {
      expect(verifyConfirmToken(SECRET, token)).toBeUndefined()
    }
  })

  test("refuses a secret shorter than 32 characters", () => {
    expect(() => createConfirmToken("short", TARGET)).toThrow()
    expect(() => verifyConfirmToken("short", "a.b")).toThrow()
  })

  test("answers the target of a token it signed", () => {
    const token = createConfirmToken(SECRET, TARGET)

    expect(token).toMatch(/^[\w-]+\.[\w-]+$/)
    expect(verifyConfirmToken(SECRET, token)).toEqual(TARGET)
  })
})

describe("verifyUnsubscribeToken", () => {
  test("refuses a token signed with another secret", () => {
    const token = createUnsubscribeToken("b".repeat(64), UNSUBSCRIBE)

    expect(verifyUnsubscribeToken(SECRET, token)).toBeUndefined()
  })

  test("refuses a token whose payload names another contact or topic", () => {
    const [, signature] = createUnsubscribeToken(SECRET, UNSUBSCRIBE).split(".")

    for (const fields of [
      [1, "unsubscribe", "ct_other", "tp_abc"],
      [1, "unsubscribe", "ct_abc", "tp_other"],
    ]) {
      expect(verifyUnsubscribeToken(SECRET, `${encode(fields)}.${signature}`)).toBeUndefined()
    }
  })

  test("refuses a changed signature, a missing part and an extra part", () => {
    const token = createUnsubscribeToken(SECRET, UNSUBSCRIBE)
    const [payload, signature = ""] = token.split(".")
    const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`

    expect(verifyUnsubscribeToken(SECRET, `${payload}.${flipped}`)).toBeUndefined()
    expect(verifyUnsubscribeToken(SECRET, payload ?? "")).toBeUndefined()
    expect(verifyUnsubscribeToken(SECRET, `${token}.extra`)).toBeUndefined()
  })

  test("refuses a confirm or preferences token signed with the same secret", () => {
    expect(verifyUnsubscribeToken(SECRET, createConfirmToken(SECRET, TARGET))).toBeUndefined()
    expect(
      verifyUnsubscribeToken(SECRET, createPreferencesToken(SECRET, PREFERENCES)),
    ).toBeUndefined()
  })

  test("refuses a signed payload of another version or shape", () => {
    for (const fields of [
      [2, "unsubscribe", "ct_abc", "tp_abc"],
      [1, "unsubscribe", "ct_abc"],
      [1, "unsubscribe", "ct_abc", "tp_abc", "extra"],
      [1, "unsubscribe", "", "tp_abc"],
      [1, "unsubscribe", "ct_abc", 7],
    ]) {
      expect(verifyUnsubscribeToken(SECRET, signPayload(encode(fields)))).toBeUndefined()
    }
  })

  test("answers the target of a token it signed, which carries no expiry", () => {
    const token = createUnsubscribeToken(SECRET, UNSUBSCRIBE)
    const [payload = ""] = token.split(".")

    expect(verifyUnsubscribeToken(SECRET, token)).toEqual(UNSUBSCRIBE)
    expect(JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))).toEqual([
      1,
      "unsubscribe",
      "ct_abc",
      "tp_abc",
    ])
  })
})

describe("verifyPreferencesToken", () => {
  test("refuses a token signed with another secret or naming another contact", () => {
    const [, signature] = createPreferencesToken(SECRET, PREFERENCES).split(".")

    expect(
      verifyPreferencesToken(SECRET, createPreferencesToken("b".repeat(64), PREFERENCES)),
    ).toBeUndefined()
    expect(
      verifyPreferencesToken(SECRET, `${encode([1, "preferences", "ct_other"])}.${signature}`),
    ).toBeUndefined()
  })

  test("refuses an unsubscribe or confirm token signed with the same secret", () => {
    expect(
      verifyPreferencesToken(SECRET, createUnsubscribeToken(SECRET, UNSUBSCRIBE)),
    ).toBeUndefined()
    expect(verifyPreferencesToken(SECRET, createConfirmToken(SECRET, TARGET))).toBeUndefined()
  })

  test("refuses a signed payload of another shape", () => {
    for (const fields of [
      [1, "preferences"],
      [1, "preferences", "ct_abc", "tp_abc"],
      [1, "preferences", 7],
    ]) {
      expect(verifyPreferencesToken(SECRET, signPayload(encode(fields)))).toBeUndefined()
    }
  })

  test("answers the target of a token it signed", () => {
    const token = createPreferencesToken(SECRET, PREFERENCES)

    expect(verifyPreferencesToken(SECRET, token)).toEqual(PREFERENCES)
  })
})

describe("verifyClickToken", () => {
  const CLICK = { messageId: "msg_abc", linkIndex: 2 }

  test("answers the copy and the link a token names", () => {
    expect(verifyClickToken(SECRET, createClickToken(SECRET, CLICK))).toEqual(CLICK)
  })

  test("refuses a token signed with another secret", () => {
    expect(verifyClickToken(SECRET, createClickToken("b".repeat(64), CLICK))).toBeUndefined()
  })

  test("refuses a token whose link number was changed after signing", () => {
    const [, signature] = createClickToken(SECRET, CLICK).split(".")
    const forged = `${encode([1, "click", "msg_abc", 3])}.${signature}`

    expect(verifyClickToken(SECRET, forged)).toBeUndefined()
  })

  test("refuses a token of another kind and a link number that is not one", () => {
    expect(verifyClickToken(SECRET, createUnsubscribeToken(SECRET, UNSUBSCRIBE))).toBeUndefined()
    expect(
      verifyClickToken(SECRET, signPayload(encode([1, "click", "msg_abc", -1]))),
    ).toBeUndefined()
    expect(
      verifyClickToken(SECRET, signPayload(encode([1, "click", "msg_abc", "0"]))),
    ).toBeUndefined()
  })
})
