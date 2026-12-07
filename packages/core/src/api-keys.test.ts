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

  test("hashes the empty string", async () => {
    expect(await hashApiKey("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    )
  })

  test("returns the same hash for the same token", async () => {
    expect(await hashApiKey("chute_token")).toBe(await hashApiKey("chute_token"))
  })

  test("returns different hashes for tokens that differ by one character", async () => {
    expect(await hashApiKey("chute_tokenA")).not.toBe(await hashApiKey("chute_tokenB"))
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
  test("accepts every listed scope", () => {
    for (const scope of API_KEY_SCOPES) expect(isApiKeyScope(scope)).toBe(true)
  })

  test("rejects an unknown or misspelled scope", () => {
    expect(isApiKeyScope("broadcasts")).toBe(false)
    expect(isApiKeyScope("Send")).toBe(false)
    expect(isApiKeyScope("")).toBe(false)
  })
})

describe("isAgentGrantable", () => {
  test("keeps broadcast approval from agents", () => {
    expect(isAgentGrantable("broadcasts:approve")).toBe(false)
  })

  test("lets an agent hold every other scope", () => {
    const grantable = API_KEY_SCOPES.filter(isAgentGrantable)

    expect(grantable).toEqual(["send", "contacts", "broadcasts:draft", "admin"])
  })
})

describe("hasScope", () => {
  test("allows a scope the key holds", () => {
    expect(hasScope(["send", "contacts"], "contacts")).toBe(true)
  })

  test("refuses a scope the key lacks", () => {
    expect(hasScope(["send"], "contacts")).toBe(false)
  })

  test("refuses everything for a key without scopes", () => {
    expect(hasScope([], "send")).toBe(false)
  })

  test("does not let admin stand in for another scope", () => {
    expect(hasScope(["admin"], "send")).toBe(false)
    expect(hasScope(["admin"], "broadcasts:approve")).toBe(false)
  })

  test("does not let a draft scope approve a broadcast", () => {
    expect(hasScope(["broadcasts:draft"], "broadcasts:approve")).toBe(false)
  })
})
