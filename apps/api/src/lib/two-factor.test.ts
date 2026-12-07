import { describe, expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { env } from "../env"
import { getCookieHeader, requestApp, signUpTestPerson } from "../test-api"

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

function decodeBase32(value: string) {
  const bits = Array.from(value.replace(/=+$/, "").toUpperCase(), character =>
    BASE32_ALPHABET.indexOf(character).toString(2).padStart(5, "0"),
  ).join("")
  const bytes = bits.match(/.{8}/g) ?? []
  return Buffer.from(bytes.map(byte => Number.parseInt(byte, 2)))
}

/** The code an authenticator app shows now for an `otpauth://` URI (RFC 6238, SHA-1). */
function getTotpCode(totpUri: string) {
  const secret = new URL(totpUri).searchParams.get("secret") ?? ""
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)))

  const digest = createHmac("sha1", decodeBase32(secret)).update(counter).digest()
  const offset = (digest.at(-1) ?? 0) & 0xf
  const code = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
  return code.toString().padStart(6, "0")
}

async function postAuth(path: string, body: unknown, cookie?: string) {
  return await requestApp(`/api/auth${path}`, {
    method: "POST",
    headers: { origin: env.BETTER_AUTH_URL, ...(cookie && { cookie }) },
    body,
  })
}

async function listWorkspaces(cookie: string) {
  return await requestApp("/rpc/workspaces/list", {
    method: "POST",
    headers: { cookie, "x-csrf-token": "orpc" },
    body: { json: {} },
  })
}

describe.skipIf(skipWithoutPostgres)("two-factor sign-in", () => {
  test("lets a session from a password alone reach no procedure", async () => {
    await using person = await signUpTestPerson({ twoFactor: false })

    expect((await listWorkspaces(person.cookie)).status).toBe(403)
  })

  test("sets up with an app's code, ends other sessions, then asks for a code after every password", async () => {
    await using person = await signUpTestPerson({ twoFactor: false })
    const otherDevice = getCookieHeader(
      await postAuth("/sign-in/email", { email: person.email, password: person.password }),
    )
    expect((await listWorkspaces(otherDevice)).status).toBe(403)

    const enabled = await postAuth(
      "/two-factor/enable",
      { password: person.password },
      person.cookie,
    )
    const { totpURI, backupCodes } = (await enabled.json()) as {
      totpURI: string
      backupCodes: string[]
    }
    expect(backupCodes.length).toBeGreaterThan(0)

    const confirmed = await postAuth(
      "/two-factor/verify-totp",
      { code: getTotpCode(totpURI) },
      person.cookie,
    )
    expect(confirmed.status).toBe(200)
    expect((await listWorkspaces(getCookieHeader(confirmed))).status).toBe(200)
    expect((await listWorkspaces(otherDevice)).status).toBe(401)

    const signIn = await postAuth("/sign-in/email", {
      email: person.email,
      password: person.password,
    })
    expect(await signIn.json()).toMatchObject({ twoFactorRedirect: true })
    const pending = getCookieHeader(signIn)
    expect((await listWorkspaces(pending)).status).toBe(401)

    const wrong = await postAuth("/two-factor/verify-totp", { code: "000000" }, pending)
    expect(wrong.status).toBe(401)

    const signedIn = await postAuth(
      "/two-factor/verify-totp",
      { code: getTotpCode(totpURI) },
      pending,
    )
    expect(signedIn.status).toBe(200)
    expect((await listWorkspaces(getCookieHeader(signedIn))).status).toBe(200)
  })
})
