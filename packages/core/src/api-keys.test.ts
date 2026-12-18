import { describe, expect, test } from "bun:test"
import {
  API_KEY_PREFIX,
  API_KEY_SCOPES,
  generateApiKey,
  hashApiKey,
  hasScope,
  isAgentGrantable,
  isApiKeyScope,
} from "./api-keys"

describe("hashApiKey", () => {
  test("returns the SHA-256 digest as lowercase hex", async () => {
    // The published SHA-256 test vector for "abc".
    expect(await hashApiKey("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    )
  })
})

describe("generateApiKey", () => {
  test("returns a prefixed token of 43 letters and digits", async () => {
    const { token } = await generateApiKey()

    expect(token.startsWith(API_KEY_PREFIX)).toBe(true)
    expect(token.slice(API_KEY_PREFIX.length)).toMatch(/^[A-Za-z0-9]{43}$/)
  })

  test("returns the token's hash and its last four characters", async () => {
    const { token, keyHash, keyHint } = await generateApiKey()

    expect(keyHash).toBe(await hashApiKey(token))
    expect(keyHint).toBe(token.slice(-4))
  })

  test("never repeats a token", async () => {
    const [first, second] = await Promise.all([generateApiKey(), generateApiKey()])

    expect(first.token).not.toBe(second.token)
    expect(first.keyHash).not.toBe(second.keyHash)
  })
})

describe("isApiKeyScope", () => {
  test("rejects an unknown or misspelled scope", () => {
    expect(isApiKeyScope("broadcasts")).toBe(false)
    expect(isApiKeyScope("Send")).toBe(false)
    expect(isApiKeyScope("")).toBe(false)
  })
})

describe("isAgentGrantable", () => {
  test("lets an agent hold every scope but broadcast approval", () => {
    const grantable = API_KEY_SCOPES.filter(isAgentGrantable)

    expect(grantable).toEqual(["send", "contacts", "broadcasts:draft", "admin"])
  })
})

describe("hasScope", () => {
  test.each([
    [["send", "contacts"], "contacts", true],
    [["send"], "contacts", false],
    [[], "send", false],
    [["admin"], "send", false],
    [["admin"], "broadcasts:approve", false],
    [["broadcasts:draft"], "broadcasts:approve", false],
  ] as const)("a key with %p asking for %p gets %p", (scopes, scope, expected) => {
    expect(hasScope(scopes, scope)).toBe(expected)
  })
})
