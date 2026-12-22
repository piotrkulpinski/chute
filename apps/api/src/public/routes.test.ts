import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test"
import { createHash } from "node:crypto"
import { db } from "@chute/database"
import {
  consents,
  contacts,
  subscriptions,
  suppressions,
  topics,
  workspaces,
} from "@chute/database/schema"
import { createTestBlock, createTestDomain } from "@chute/database/test-address-checks"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { insertTestRow, getTestRow } from "@chute/database/test-rows"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { findWorkspaceTokenSecret } from "@chute/database/workspaces"
import { DAY_MS } from "@underpin/utils"
import { and, eq } from "drizzle-orm"
import { app } from "../app"
import { createConfirmToken } from "../lib/link-tokens"
import { startTestJobs, stopTestJobs } from "../lib/test-jobs"
import { createTestKey, requestApp } from "../test-api"
import { createPublicClient } from "../test-public"
import { tamper } from "../test-tokens"

const ONE_CLICK: [string, string][] = [["List-Unsubscribe", "One-Click"]]

const TEN_YEARS_MS = 10 * 365 * DAY_MS

/** A page's HTML with each run of whitespace collapsed to one space, as a browser reads it. */
async function readPage(response: Response) {
  return (await response.text()).replaceAll(/\s+/g, " ")
}

/** A pending double opt-in request on the client's workspace, and its confirmation token. */
async function createConfirmRequest(
  client: Awaited<ReturnType<typeof createPublicClient>>,
  email = "new@example.com",
) {
  const response = await client.subscribe({ email, topics: ["newsletter"] })
  const token = await client.getConfirmToken(response.body.messageId ?? "")

  return { token, contactId: response.body.contact?.id ?? "" }
}

afterEach(() => {
  setSystemTime()
})

describe.skipIf(skipWithoutPostgres)("the host mapping", () => {
  test("serves the public routes on the workspace's marketing domain", async () => {
    await using client = await createPublicClient()
    const host = `marketing-${client.publicDomain}`
    await db
      .update(workspaces)
      .set({ marketingDomain: host })
      .where(eq(workspaces.id, client.workspaceId))
    const token = client.signUnsubscribe()

    const page = await client.requestPublic(`/preferences/${client.signPreferences()}`, { host })
    const oneClick = await client.requestPublic(`/unsubscribe/${token}`, {
      host,
      method: "POST",
      form: ONE_CLICK,
    })
    const api = await client.requestPublic("/rpc/workspaces/list", { host, method: "POST" })

    expect(page.status).toBe(200)
    expect(oneClick.status).toBe(200)
    expect(api.status).toBe(404)
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "unsubscribed",
      source: "one_click",
    })
  })

  test("answers 404 to a public route on a host no workspace has", async () => {
    await using client = await createPublicClient()
    const token = client.signUnsubscribe()

    for (const host of ["unknown.example.com", "localhost"]) {
      const page = await client.requestPublic(`/unsubscribe/${token}`, { host })
      const oneClick = await client.requestPublic(`/unsubscribe/${token}`, {
        host,
        method: "POST",
        form: ONE_CLICK,
      })

      expect(page.status).toBe(404)
      expect(oneClick.status).toBe(404)
    }
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "subscribed",
    })
  })

  test("keeps the API, the MCP server and sign-in off a public domain", async () => {
    await using client = await createPublicClient()
    const { token } = await createTestKey(client.workspaceId, ["admin"])

    const responses = await Promise.all([
      client.requestPublic(`/v1/workspaces/${client.workspace.slug}`, {
        headers: { authorization: `Bearer ${token}` },
      }),
      client.requestPublic("/rpc/workspaces/list", { method: "POST" }),
      client.requestPublic("/mcp", { method: "POST" }),
      client.requestPublic("/api/auth/get-session"),
      client.requestPublic("/metrics"),
      client.requestPublic("/"),
    ])

    for (const response of responses) {
      expect(response.status).toBe(404)
      expect(response.headers.get("content-type")).toContain("text/html")
    }
  })

  test("answers 404 to everything but the health check on an unknown host", async () => {
    await using client = await createPublicClient()
    const { token } = await createTestKey(client.workspaceId, ["admin"])
    const host = "stray.example.com"

    const responses = await Promise.all([
      client.requestPublic(`/v1/workspaces/${client.workspace.slug}`, {
        host,
        headers: { authorization: `Bearer ${token}` },
      }),
      client.requestPublic("/rpc/workspaces/list", { host, method: "POST" }),
      client.requestPublic("/mcp", { host, method: "POST" }),
      client.requestPublic("/api/auth/get-session", { host }),
      client.requestPublic("/", { host }),
      client.requestPublic("/metrics", { host }),
    ])
    const health = await client.requestPublic("/healthz", { host })

    expect(responses.map(response => response.status)).toEqual([404, 404, 404, 404, 404, 404])
    expect(health.status).toBe(200)
  })

  test("serves the API on loopback by name and by address", async () => {
    await using client = await createPublicClient()
    const { token } = await createTestKey(client.workspaceId, ["admin"])

    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const response = await client.requestPublic(`/v1/workspaces/${client.workspace.slug}`, {
        host,
        headers: { authorization: `Bearer ${token}` },
      })

      expect(response.status).toBe(200)
    }
  })

  test("still serves the API on its own host", async () => {
    await using client = await createPublicClient()
    const { token } = await createTestKey(client.workspaceId, ["admin"])

    const response = await requestApp(`/v1/workspaces/${client.workspace.slug}`, { token })

    expect(response.status).toBe(200)
  })

  test("matches the host whatever its case, port or trailing dot", async () => {
    await using client = await createPublicClient()
    const path = `/preferences/${client.signPreferences()}`

    for (const host of [
      client.publicDomain.toUpperCase(),
      `${client.publicDomain}:8443`,
      `${client.publicDomain}.`,
    ]) {
      expect((await client.requestPublic(path, { host })).status).toBe(200)
    }
  })

  test("refuses a link of another workspace on this workspace's domain", async () => {
    await using client = await createPublicClient()
    await using other = await createPublicClient()

    const page = await client.requestPublic(`/unsubscribe/${other.signUnsubscribe()}`)
    const oneClick = await client.requestPublic(`/unsubscribe/${other.signUnsubscribe()}`, {
      method: "POST",
      form: ONE_CLICK,
    })
    const preferences = await client.requestPublic(`/preferences/${other.signPreferences()}`)

    expect([page.status, oneClick.status, preferences.status]).toEqual([404, 404, 404])
    expect(await other.findSubscription(other.newsletter.id)).toMatchObject({
      status: "subscribed",
    })
  })

  test("sends no token in a Referer, caches nothing and loads no script", async () => {
    await using client = await createPublicClient()

    const response = await client.requestPublic(`/preferences/${client.signPreferences()}`)

    expect(response.headers.get("referrer-policy")).toBe("same-origin")
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'")
    expect(response.headers.get("content-security-policy")).toContain("form-action 'self'")
    expect(response.headers.get("content-security-policy")).toContain("script-src 'none'")
    expect(await response.text()).not.toContain("<script")
  })
})

async function expectUnconfirmed(contactId: string) {
  expect(await getTestRow(contacts, eq(contacts.id, contactId))).toMatchObject({
    status: "pending",
  })
  expect(await getTestRow(consents, eq(consents.contactId, contactId))).toMatchObject({
    confirmedAt: null,
  })
  expect(await db.$count(subscriptions, eq(subscriptions.contactId, contactId))).toBe(0)
}

async function expectConfirmed(contactId: string) {
  expect(await getTestRow(contacts, eq(contacts.id, contactId))).toMatchObject({
    status: "active",
  })
  const consent = await getTestRow(consents, eq(consents.contactId, contactId))
  expect(consent.confirmedAt).toBeInstanceOf(Date)
  expect(
    await db.$count(
      subscriptions,
      and(eq(subscriptions.contactId, contactId), eq(subscriptions.status, "subscribed")),
    ),
  ).toBe(1)
}

async function createExpiredToken(workspaceId: string, contactId: string) {
  const consent = await getTestRow(consents, eq(consents.contactId, contactId))
  const secret = (await findWorkspaceTokenSecret(workspaceId)) ?? ""

  return createConfirmToken(secret, {
    consentId: consent.id,
    expiresAt: new Date(Date.now() - 1000),
  })
}

describe.skipIf(skipWithoutPostgres)("GET /confirm/:token", () => {
  beforeAll(async () => {
    await startTestJobs()
  })

  afterAll(async () => {
    await stopTestJobs()
  })

  test("confirms nothing when a mail scanner only fetches the link", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)

    const first = await client.requestPublic(`/confirm/${token}`)
    const second = await client.requestPublic(`/confirm/${token}`)

    expect(first.status).toBe(200)
    const page = await readPage(first)
    expect(page).toContain("Confirm your subscription")
    expect(page).toContain("Example News")
    expect(page).toContain("new@example.com")
    expect(page).toContain(`<form method="post" action="/confirm/${token}">`)
    expect(page).toContain(`<button type="submit" class="primary">`)
    expect(second.status).toBe(200)
    await expectUnconfirmed(contactId)
  })

  test("allows the script that posts the form, and no other", async () => {
    await using client = await createPublicClient()
    const { token } = await createConfirmRequest(client)

    const response = await client.requestPublic(`/confirm/${token}`)

    const script = /<script>(.*?)<\/script>/s.exec(await response.text())?.[1] ?? ""
    const hash = createHash("sha256").update(script).digest("base64")
    expect(script).toContain("submit()")
    expect(response.headers.get("content-security-policy")).toContain(
      `script-src 'sha256-${hash}';`,
    )
  })

  test("lets the form follow the redirect to the thank-you URL's origin, and no other", async () => {
    await using client = await createPublicClient()
    await db
      .update(workspaces)
      .set({ confirmRedirectUrl: "https://thanks.example.com/welcome?from=email" })
      .where(eq(workspaces.id, client.workspaceId))
    const { token } = await createConfirmRequest(client)

    const confirmPage = await client.requestPublic(`/confirm/${token}`)
    const preferencesPage = await client.requestPublic(`/preferences/${client.signPreferences()}`)

    // A browser checks `form-action` on every redirect that follows a form post.
    const policy = confirmPage.headers.get("content-security-policy") ?? ""
    expect(policy).toContain("form-action 'self' https://thanks.example.com;")
    expect(policy).not.toContain("*")
    expect(preferencesPage.headers.get("content-security-policy")).toContain("form-action 'self';")
  })

  test("keeps the form on this host when the workspace has no thank-you URL", async () => {
    await using client = await createPublicClient()
    const { token } = await createConfirmRequest(client)

    const response = await client.requestPublic(`/confirm/${token}`)

    expect(response.headers.get("content-security-policy")).toContain("form-action 'self';")
  })

  test("refuses a tampered token with a 404 page and no button", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)

    const response = await client.requestPublic(`/confirm/${tamper(token)}`)

    expect(response.status).toBe(404)
    const page = await response.text()
    expect(page).toContain("This link doesn’t work")
    expect(page).not.toContain("<form")
    await expectUnconfirmed(contactId)
  })

  test("refuses an expired token with a 410 page and no button", async () => {
    await using client = await createPublicClient()
    const { contactId } = await createConfirmRequest(client)
    const expired = await createExpiredToken(client.workspaceId, contactId)

    const response = await client.requestPublic(`/confirm/${expired}`)

    expect(response.status).toBe(410)
    const page = await response.text()
    expect(page).toContain("This link has expired")
    expect(page).not.toContain("<form")
    await expectUnconfirmed(contactId)
  })

  test("says a used link was used, with no button", async () => {
    await using client = await createPublicClient()
    const { token } = await createConfirmRequest(client)
    await client.requestPublic(`/confirm/${token}`, { method: "POST" })

    const response = await client.requestPublic(`/confirm/${token}`)

    expect(response.status).toBe(200)
    const page = await response.text()
    expect(page).toContain("You’re already subscribed")
    expect(page).not.toContain("<form")
  })

  test("refuses an address suppressed since the request, with no button", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)
    await db
      .insert(suppressions)
      .values({ workspaceId: client.workspaceId, email: "new@example.com", reason: "complaint" })

    const response = await client.requestPublic(`/confirm/${token}`)

    expect(response.status).toBe(200)
    const page = await response.text()
    expect(page).toContain("We can’t email this address")
    expect(page).not.toContain("<form")
    await expectUnconfirmed(contactId)
  })

  test("answers 404 to a valid link on the app's own host", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)

    const response = await requestApp(`/confirm/${token}`)

    expect(response.status).toBe(404)
    await expectUnconfirmed(contactId)
  })

  test("confirms nothing on a HEAD request, which link checkers send", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)

    const response = await client.requestPublic(`/confirm/${token}`, { method: "HEAD" })

    expect(response.status).toBe(200)
    await expectUnconfirmed(contactId)
  })
})

describe.skipIf(skipWithoutPostgres)("POST /confirm/:token", () => {
  beforeAll(async () => {
    await startTestJobs()
  })

  afterAll(async () => {
    await stopTestJobs()
  })

  test("confirms from the page's form", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)
    const page = await readPage(await client.requestPublic(`/confirm/${token}`))
    const action = /<form method="post" action="([^"]+)">/.exec(page)?.[1] ?? ""

    // A browser posts the form with the page's own origin and no fields.
    const response = await client.requestPublic(action, {
      method: "POST",
      form: [],
      headers: { origin: `https://${client.publicDomain}` },
    })

    expect(action).toBe(`/confirm/${token}`)
    expect(response.status).toBe(200)
    expect(await readPage(response)).toContain("You’re subscribed")
    await expectConfirmed(contactId)
  })

  test("confirms once, then says so again on a second post", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)

    const first = await client.requestPublic(`/confirm/${token}`, { method: "POST" })
    const second = await client.requestPublic(`/confirm/${token}`, { method: "POST" })

    expect(first.status).toBe(200)
    const page = await readPage(first)
    expect(page).toContain("You’re subscribed")
    expect(page).toContain("--accent: #0f766e")
    expect(second.status).toBe(200)
    expect(await second.text()).toContain("You’re already subscribed")
    await expectConfirmed(contactId)
  })

  test("refuses a tampered token with a 404 page and changes nothing", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)

    const response = await client.requestPublic(`/confirm/${tamper(token)}`, { method: "POST" })

    expect(response.status).toBe(404)
    expect(await response.text()).toContain("This link doesn’t work")
    await expectUnconfirmed(contactId)
  })

  test("refuses an expired token with a 410 page and changes nothing", async () => {
    await using client = await createPublicClient()
    const { contactId } = await createConfirmRequest(client)
    const expired = await createExpiredToken(client.workspaceId, contactId)

    const response = await client.requestPublic(`/confirm/${expired}`, { method: "POST" })

    expect(response.status).toBe(410)
    expect(await response.text()).toContain("This link has expired")
    await expectUnconfirmed(contactId)
  })

  test("refuses an address suppressed since the request, and changes nothing", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)
    await db
      .insert(suppressions)
      .values({ workspaceId: client.workspaceId, email: "new@example.com", reason: "complaint" })

    const response = await client.requestPublic(`/confirm/${token}`, { method: "POST" })

    expect(response.status).toBe(200)
    expect(await response.text()).toContain("We can’t email this address")
    await expectUnconfirmed(contactId)
  })

  test("refuses an address blocked since the request, and changes nothing", async () => {
    await using client = await createPublicClient()
    const domain = createTestDomain()
    const { token, contactId } = await createConfirmRequest(client, `new@${domain}`)
    await using _ = await createTestBlock("domain", domain)

    const response = await client.requestPublic(`/confirm/${token}`, { method: "POST" })

    expect(response.status).toBe(200)
    expect(await response.text()).toContain("We can’t email this address")
    await expectUnconfirmed(contactId)
  })

  test("refuses a form posted from another site, and changes nothing", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)

    const crossSite = await client.requestPublic(`/confirm/${token}`, {
      method: "POST",
      headers: { origin: "https://attacker.example.net" },
    })
    const opaque = await client.requestPublic(`/confirm/${token}`, {
      method: "POST",
      headers: { origin: "null" },
    })

    expect(crossSite.status).toBe(403)
    expect(opaque.status).toBe(403)
    await expectUnconfirmed(contactId)
  })

  test("answers 404 to a valid link on the app's own host", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)

    const response = await requestApp(`/confirm/${token}`, { method: "POST" })

    expect(response.status).toBe(404)
    await expectUnconfirmed(contactId)
  })

  test("confirms once when two posts arrive at the same time", async () => {
    await using client = await createPublicClient()
    const { token, contactId } = await createConfirmRequest(client)

    const responses = await Promise.all([
      client.requestPublic(`/confirm/${token}`, { method: "POST" }),
      client.requestPublic(`/confirm/${token}`, { method: "POST" }),
    ])
    const pages = await Promise.all(responses.map(response => response.text()))

    expect(responses.map(response => response.status)).toEqual([200, 200])
    expect(pages.filter(page => page.includes("You’re subscribed"))).toHaveLength(1)
    expect(pages.filter(page => page.includes("You’re already subscribed"))).toHaveLength(1)
    await expectConfirmed(contactId)
  })

  test("redirects a confirmed link to the workspace's thank-you URL", async () => {
    await using client = await createPublicClient()
    await db
      .update(workspaces)
      .set({ confirmRedirectUrl: "https://example.com/thanks" })
      .where(eq(workspaces.id, client.workspaceId))
    const { token } = await createConfirmRequest(client)

    const first = await client.requestPublic(`/confirm/${token}`, { method: "POST" })
    const second = await client.requestPublic(`/confirm/${token}`, { method: "POST" })
    const opened = await client.requestPublic(`/confirm/${token}`)

    for (const response of [first, second, opened]) {
      expect(response.status).toBe(303)
      expect(response.headers.get("location")).toBe("https://example.com/thanks")
    }
  })
})

describe.skipIf(skipWithoutPostgres)("GET /unsubscribe/:token", () => {
  test("refuses a tampered token, a preferences token and a junk one with a 404 page", async () => {
    await using client = await createPublicClient()

    for (const token of [tamper(client.signUnsubscribe()), client.signPreferences(), "junk"]) {
      const response = await client.requestPublic(`/unsubscribe/${token}`)
      expect(response.status).toBe(404)
      expect(await response.text()).toContain("This link doesn’t work")
    }
  })

  test("refuses a link whose contact was deleted", async () => {
    await using client = await createPublicClient()
    const token = client.signUnsubscribe()
    await db.delete(contacts).where(eq(contacts.id, client.contact.id))

    expect((await client.requestPublic(`/unsubscribe/${token}`)).status).toBe(404)
  })

  test("shows the preferences form with the topic unticked, and changes nothing", async () => {
    await using client = await createPublicClient()

    const response = await client.requestPublic(`/unsubscribe/${client.signUnsubscribe()}`)

    expect(response.status).toBe(200)
    const page = await readPage(response)
    expect(page).toContain("Save to stop getting Newsletter at reader@example.com")
    expect(page).toContain(`action="/preferences/${client.signPreferences()}"`)
    expect(page).toMatch(new RegExp(`value="${client.newsletter.id}"\\s*/>`))
    expect(page).toMatch(new RegExp(`value="${client.report.id}" checked`))
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "subscribed",
      source: "api",
    })
    expect(await client.findSubscription(client.report.id)).toBeNull()
  })

  test("keeps working years after the email was sent", async () => {
    await using client = await createPublicClient()
    const token = client.signUnsubscribe()
    setSystemTime(new Date(Date.now() + TEN_YEARS_MS))

    expect((await client.requestPublic(`/unsubscribe/${token}`)).status).toBe(200)
  })
})

describe.skipIf(skipWithoutPostgres)("POST /unsubscribe/:token", () => {
  test("refuses a tampered token with 404 and changes nothing", async () => {
    await using client = await createPublicClient()

    const response = await client.requestPublic(
      `/unsubscribe/${tamper(client.signUnsubscribe())}`,
      {
        method: "POST",
        form: ONE_CLICK,
      },
    )

    expect(response.status).toBe(404)
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "subscribed",
    })
  })

  test("refuses a token naming a topic of another workspace", async () => {
    await using client = await createPublicClient()
    await using other = await createPublicClient()

    const response = await client.requestPublic(
      `/unsubscribe/${client.signUnsubscribe(other.newsletter.id)}`,
      { method: "POST", form: ONE_CLICK },
    )

    expect(response.status).toBe(404)
  })

  test("unsubscribes in one click with an empty 200, and a repeat changes nothing", async () => {
    await using client = await createPublicClient()
    const path = `/unsubscribe/${client.signUnsubscribe()}`

    const first = await client.requestPublic(path, { method: "POST", form: ONE_CLICK })
    const firstBody = await first.text()
    const afterFirst = await client.findSubscription(client.newsletter.id)
    const second = await client.requestPublic(path, { method: "POST", form: ONE_CLICK })

    expect(first.status).toBe(200)
    expect(firstBody).toBe("")
    expect(second.status).toBe(200)
    expect(await second.text()).toBe(firstBody)
    expect(afterFirst).toMatchObject({ status: "unsubscribed", source: "one_click" })
    expect(await client.findSubscription(client.newsletter.id)).toEqual(afterFirst)
  })

  test("unsubscribes in one click whatever Origin the mail client sends", async () => {
    await using client = await createPublicClient()

    const response = await client.requestPublic(`/unsubscribe/${client.signUnsubscribe()}`, {
      method: "POST",
      form: ONE_CLICK,
      headers: { origin: "null" },
    })

    expect(response.status).toBe(200)
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "unsubscribed",
    })
  })

  test("unsubscribes when the mail client posts multipart form data, as RFC 8058 allows", async () => {
    await using client = await createPublicClient()
    const body = new FormData()
    body.set("List-Unsubscribe", "One-Click")

    const response = await app.request(
      `https://${client.publicDomain}/unsubscribe/${client.signUnsubscribe()}`,
      { method: "POST", body },
    )

    expect(response.status).toBe(200)
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "unsubscribed",
      source: "one_click",
    })
  })

  test("writes an opt-out row for a default-on topic, so it stops counting the contact", async () => {
    await using client = await createPublicClient()

    const response = await client.requestPublic(
      `/unsubscribe/${client.signUnsubscribe(client.report.id)}`,
      { method: "POST", form: ONE_CLICK },
    )

    expect(response.status).toBe(200)
    expect(await client.findSubscription(client.report.id)).toMatchObject({
      status: "unsubscribed",
    })
  })

  test("unsubscribes from a topic deleted since the email was sent", async () => {
    await using client = await createPublicClient()
    await db
      .update(topics)
      .set({ deletedAt: new Date() })
      .where(eq(topics.id, client.newsletter.id))

    const response = await client.requestPublic(`/unsubscribe/${client.signUnsubscribe()}`, {
      method: "POST",
      form: ONE_CLICK,
    })

    expect(response.status).toBe(200)
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "unsubscribed",
    })
  })

  test("keeps working years after the email was sent", async () => {
    await using client = await createPublicClient()
    const token = client.signUnsubscribe()
    setSystemTime(new Date(Date.now() + TEN_YEARS_MS))

    const response = await client.requestPublic(`/unsubscribe/${token}`, {
      method: "POST",
      form: ONE_CLICK,
    })

    expect(response.status).toBe(200)
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "unsubscribed",
    })
  })
})

describe.skipIf(skipWithoutPostgres)("GET /preferences/:token", () => {
  test("refuses a tampered token and an unsubscribe token with a 404 page", async () => {
    await using client = await createPublicClient()

    for (const token of [tamper(client.signPreferences()), client.signUnsubscribe()]) {
      expect((await client.requestPublic(`/preferences/${token}`)).status).toBe(404)
    }
  })

  test("lists every topic with the contact's choice, escaped, and changes nothing", async () => {
    await using client = await createPublicClient()
    await db
      .update(topics)
      .set({ name: "<b>Report</b>", description: "Every Monday & Friday" })
      .where(eq(topics.id, client.report.id))

    const response = await client.requestPublic(`/preferences/${client.signPreferences()}`)

    expect(response.status).toBe(200)
    const page = await readPage(response)
    expect(page).toContain("Choose what Example News emails to reader@example.com.")
    expect(page).toContain("&lt;b&gt;Report&lt;/b&gt;")
    expect(page).toContain("Every Monday &amp; Friday")
    expect(page).toMatch(new RegExp(`value="${client.newsletter.id}" checked`))
    expect(page).toMatch(new RegExp(`value="${client.report.id}" checked`))
    expect(await db.$count(subscriptions, eq(subscriptions.contactId, client.contact.id))).toBe(1)
  })

  test("keeps working years after the email was sent", async () => {
    await using client = await createPublicClient()
    const token = client.signPreferences()
    setSystemTime(new Date(Date.now() + TEN_YEARS_MS))

    expect((await client.requestPublic(`/preferences/${token}`)).status).toBe(200)
  })

  test("explains why a contact that opted out of everything cannot turn a topic on", async () => {
    await using client = await createPublicClient()
    await db
      .update(contacts)
      .set({ status: "complained" })
      .where(eq(contacts.id, client.contact.id))

    const page = await readPage(
      await client.requestPublic(`/preferences/${client.signPreferences()}`),
    )

    expect(page).toContain("You unsubscribed from all email from Example News.")
    expect(page).toMatch(new RegExp(`value="${client.newsletter.id}" disabled`))
  })
})

describe.skipIf(skipWithoutPostgres)("POST /preferences/:token", () => {
  test("refuses a tampered token with a 404 page and changes nothing", async () => {
    await using client = await createPublicClient()

    const response = await client.requestPublic(
      `/preferences/${tamper(client.signPreferences())}`,
      {
        method: "POST",
        form: [["action", "unsubscribe_all"]],
      },
    )

    expect(response.status).toBe(404)
    expect(await db.$count(subscriptions, eq(subscriptions.contactId, client.contact.id))).toBe(1)
  })

  test("refuses a form posted from another site, and accepts one from this host", async () => {
    await using client = await createPublicClient()
    const path = `/preferences/${client.signPreferences()}`
    const form: [string, string][] = [["action", "unsubscribe_all"]]

    const crossSite = await client.requestPublic(path, {
      method: "POST",
      form,
      headers: { origin: "https://attacker.example.net" },
    })
    const countAfterCrossSite = await db.$count(
      subscriptions,
      and(eq(subscriptions.contactId, client.contact.id), eq(subscriptions.status, "unsubscribed")),
    )
    const sameSite = await client.requestPublic(path, {
      method: "POST",
      form,
      headers: { origin: `https://${client.publicDomain}` },
    })

    expect(crossSite.status).toBe(403)
    expect(countAfterCrossSite).toBe(0)
    expect(sameSite.status).toBe(303)
  })

  test("writes only the boxes that changed, and redirects to the saved page", async () => {
    await using client = await createPublicClient()
    const token = client.signPreferences()

    // The newsletter box is cleared, the report box stays ticked.
    const response = await client.requestPublic(`/preferences/${token}`, {
      method: "POST",
      form: [
        ["shown", client.newsletter.id],
        ["shown", client.report.id],
        ["topic", client.report.id],
        ["action", "save"],
      ],
    })

    expect(response.status).toBe(303)
    expect(response.headers.get("location")).toBe(`/preferences/${token}?notice=saved`)
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "unsubscribed",
      source: "preferences",
    })
    expect(await client.findSubscription(client.report.id)).toBeNull()

    const saved = await client.requestPublic(`/preferences/${token}?notice=saved`)
    expect(await readPage(saved)).toContain("Your preferences are saved.")
  })

  test("leaves a topic the form did not show as it is", async () => {
    await using client = await createPublicClient()

    await client.requestPublic(`/preferences/${client.signPreferences()}`, {
      method: "POST",
      form: [
        ["shown", client.report.id],
        ["topic", client.report.id],
      ],
    })

    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "subscribed",
    })
  })

  test("turns a notification topic back on for an active contact", async () => {
    await using client = await createPublicClient()
    await db.insert(subscriptions).values({
      workspaceId: client.workspaceId,
      contactId: client.contact.id,
      topicId: client.report.id,
      status: "unsubscribed",
      source: "one_click",
    })

    await client.requestPublic(`/preferences/${client.signPreferences()}`, {
      method: "POST",
      form: [
        ["shown", client.report.id],
        ["topic", client.report.id],
      ],
    })

    expect(await client.findSubscription(client.report.id)).toMatchObject({
      status: "subscribed",
      source: "preferences",
    })
  })

  test("never turns a marketing topic on, which needs double opt-in", async () => {
    await using client = await createPublicClient()
    await db
      .update(subscriptions)
      .set({ status: "unsubscribed" })
      .where(
        and(
          eq(subscriptions.contactId, client.contact.id),
          eq(subscriptions.topicId, client.newsletter.id),
        ),
      )
    const path = `/preferences/${client.signPreferences()}`

    const page = await readPage(await client.requestPublic(path))
    await client.requestPublic(path, {
      method: "POST",
      form: [
        ["shown", client.newsletter.id],
        ["topic", client.newsletter.id],
      ],
    })

    expect(page).toMatch(new RegExp(`value="${client.newsletter.id}" disabled`))
    expect(page).toContain("To turn on a topic that is off here, sign up for it again")
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "unsubscribed",
      source: "api",
    })
  })

  test("never turns a topic on for a contact that is not active", async () => {
    await using client = await createPublicClient()

    for (const status of ["pending", "unsubscribed", "complained", "bounced"] as const) {
      await db.update(contacts).set({ status }).where(eq(contacts.id, client.contact.id))
      await db
        .insert(subscriptions)
        .values({
          workspaceId: client.workspaceId,
          contactId: client.contact.id,
          topicId: client.report.id,
          status: "unsubscribed",
          source: "one_click",
        })
        .onConflictDoNothing({ target: [subscriptions.contactId, subscriptions.topicId] })

      const response = await client.requestPublic(`/preferences/${client.signPreferences()}`, {
        method: "POST",
        form: [
          ["shown", client.report.id],
          ["topic", client.report.id],
        ],
      })

      expect(response.status).toBe(303)
      expect(await client.findSubscription(client.report.id)).toMatchObject({
        status: "unsubscribed",
        source: "one_click",
      })
    }
  })

  test("unsubscribes from all, so a topic created later never counts the contact", async () => {
    await using client = await createPublicClient()
    const token = client.signPreferences()

    const response = await client.requestPublic(`/preferences/${token}`, {
      method: "POST",
      form: [["action", "unsubscribe_all"]],
    })
    const later = await insertTestRow(topics, {
      workspaceId: client.workspaceId,
      key: "alerts",
      name: "Alerts",
      kind: "notification",
      defaultSubscribed: true,
    })
    const page = await readPage(await client.requestPublic(`/preferences/${token}`))

    expect(response.headers.get("location")).toBe(`/preferences/${token}?notice=unsubscribed_all`)
    for (const topic of [client.newsletter, client.report]) {
      expect(await client.findSubscription(topic.id)).toMatchObject({
        status: "unsubscribed",
        source: "preferences",
      })
    }
    expect(await getTestRow(contacts, eq(contacts.id, client.contact.id))).toMatchObject({
      status: "unsubscribed",
    })
    expect(page).toContain("You unsubscribed from all email from Example News.")
    expect(page).toMatch(new RegExp(`value="${later.id}" disabled`))
  })

  test("refuses a form posted from an opaque origin, which a browser sends as null", async () => {
    await using client = await createPublicClient()

    const response = await client.requestPublic(`/preferences/${client.signPreferences()}`, {
      method: "POST",
      form: [["action", "unsubscribe_all"]],
      headers: { origin: "null" },
    })

    expect(response.status).toBe(403)
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "subscribed",
    })
  })

  test("accepts a form a browser posts without an Origin header", async () => {
    await using client = await createPublicClient()

    const response = await client.requestPublic(`/preferences/${client.signPreferences()}`, {
      method: "POST",
      form: [
        ["shown", client.newsletter.id],
        ["action", "save"],
      ],
    })

    expect(response.status).toBe(303)
    expect(await client.findSubscription(client.newsletter.id)).toMatchObject({
      status: "unsubscribed",
    })
  })

  test("refuses a body over the limit", async () => {
    await using client = await createPublicClient()

    const response = await client.requestPublic(`/preferences/${client.signPreferences()}`, {
      method: "POST",
      form: [["shown", "x".repeat(70 * 1024)]],
    })

    expect(response.status).toBe(413)
  })
})

describe.skipIf(skipWithoutPostgres)("a workspace without branding", () => {
  test("names itself on its pages", async () => {
    await using fixture = await createTestWorkspace()
    const publicDomain = `${fixture.workspace.slug}.news.example.com`
    await db.update(workspaces).set({ publicDomain }).where(eq(workspaces.id, fixture.workspace.id))

    const response = await requestApp(`https://${publicDomain}/somewhere`)

    expect(response.status).toBe(404)
    expect(await response.text()).toContain(fixture.workspace.name)
  })
})
