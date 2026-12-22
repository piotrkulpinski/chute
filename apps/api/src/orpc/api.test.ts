import { describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import { workspaces } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { eq } from "drizzle-orm"
import { env } from "../env"
import { createTestKey, requestApp, requestRpc, signUpTestPerson } from "../test-api"

describe.skipIf(skipWithoutPostgres)("the API on /v1", () => {
  test("rejects a request without a key, with a malformed key and with an unknown key", async () => {
    await using fixture = await createTestWorkspace()
    const path = `/v1/workspaces/${fixture.workspace.slug}`

    expect((await requestApp(path)).status).toBe(401)
    expect((await requestApp(path, { headers: { authorization: "Basic abc" } })).status).toBe(401)
    expect((await requestApp(path, { token: "chute_not-a-real-key" })).status).toBe(401)
  })

  test("rejects a revoked key", async () => {
    await using fixture = await createTestWorkspace()
    const admin = await createTestKey(fixture.workspace.id, ["admin", "send"])
    const doomed = await createTestKey(fixture.workspace.id, ["send"])

    const revoke = await requestApp(
      `/v1/workspaces/${fixture.workspace.slug}/api-keys/${doomed.apiKey.id}`,
      { method: "DELETE", token: admin.token },
    )
    expect(revoke.status).toBe(200)

    const response = await requestApp("/v1/workspaces", { token: doomed.token })
    expect(response.status).toBe(401)
  })

  test("resolves the key's workspace", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["send"])

    const list = await requestApp("/v1/workspaces", { token })
    const byId = await requestApp(`/v1/workspaces/${fixture.workspace.id}`, { token })

    expect(list.status).toBe(200)
    expect(await list.json()).toMatchObject({ data: [{ id: fixture.workspace.id }] })
    expect(byId.status).toBe(200)
    expect(await byId.json()).toMatchObject({ slug: fixture.workspace.slug })
  })

  test("answers 404 for another workspace, as for one that does not exist", async () => {
    await using own = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { token } = await createTestKey(own.workspace.id, ["admin"])

    const response = await requestApp(`/v1/workspaces/${other.workspace.slug}/api-keys`, { token })

    expect(response.status).toBe(404)
  })

  test("answers 403 to a key without the scope a route needs", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["send", "contacts"])

    const response = await requestApp(`/v1/workspaces/${fixture.workspace.slug}/api-keys`, {
      token,
    })

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" })
  })

  test("lists, creates and revokes keys with the admin scope", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin", "send"])
    const path = `/v1/workspaces/${fixture.workspace.slug}/api-keys`

    const created = await requestApp(path, {
      method: "POST",
      token,
      body: { name: "Sender", scopes: ["send"] },
    })
    const { apiKey, token: newToken } = (await created.json()) as {
      apiKey: { id: string; scopes: string[] }
      token: string
    }

    expect(created.status).toBe(201)
    expect(apiKey.scopes).toEqual(["send"])
    expect(newToken).toStartWith("chute_")

    const listed = (await (await requestApp(path, { token })).json()) as {
      data: { id: string }[]
    }
    expect(listed.data.map(key => key.id)).toContain(apiKey.id)

    const revoked = await requestApp(`${path}/${apiKey.id}`, { method: "DELETE", token })
    expect(await revoked.json()).toMatchObject({ id: apiKey.id, revokedAt: expect.any(String) })

    const missing = await requestApp(`${path}/key_missing`, { method: "DELETE", token })
    expect(missing.status).toBe(404)
  })

  test("refuses a key granting a scope it lacks or one only a person may hold", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const path = `/v1/workspaces/${fixture.workspace.slug}/api-keys`

    for (const scope of ["send", "broadcasts:approve"]) {
      const response = await requestApp(path, {
        method: "POST",
        token,
        body: { name: "Escalation", scopes: [scope] },
      })
      expect(response.status).toBe(403)
    }
  })

  test("refuses a key revoking a key with a scope it lacks", async () => {
    await using fixture = await createTestWorkspace()
    const admin = await createTestKey(fixture.workspace.id, ["admin"])
    const sender = await createTestKey(fixture.workspace.id, ["admin", "send"])
    const path = `/v1/workspaces/${fixture.workspace.slug}/api-keys`

    const refused = await requestApp(`${path}/${sender.apiKey.id}`, {
      method: "DELETE",
      token: admin.token,
    })
    const allowed = await requestApp(`${path}/${admin.apiKey.id}`, {
      method: "DELETE",
      token: sender.token,
    })

    expect(refused.status).toBe(403)
    expect(allowed.status).toBe(200)
  })

  test("answers 400 for an invalid body", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])

    const response = await requestApp(`/v1/workspaces/${fixture.workspace.slug}/api-keys`, {
      method: "POST",
      token,
      body: { name: "", scopes: ["everything"] },
    })

    expect(response.status).toBe(400)
  })

  test("refuses a key creating a workspace, which only a person may do", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])

    const response = await requestApp("/v1/workspaces", {
      method: "POST",
      token,
      body: { name: "Not allowed" },
    })

    expect(response.status).toBe(403)
  })

  test("renames a workspace with the admin scope, and refuses a taken slug", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`

    const renamed = await requestApp(path, { method: "PATCH", token, body: { name: "Renamed" } })
    const taken = await requestApp(path, {
      method: "PATCH",
      token,
      body: { slug: other.workspace.slug },
    })

    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toMatchObject({ name: "Renamed", slug: fixture.workspace.slug })
    expect(taken.status).toBe(409)
  })

  test("refuses branding with a plain HTTP logo, a named color or an unknown field", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`

    for (const branding of [
      { logoUrl: "http://example.com/logo.png" },
      { accentColor: "teal" },
      { siteUrl: "http://example.com" },
      { logoHeight: 500 },
      { fontFamily: '"Inter"; color: red' },
      { headerColor: "#fff" },
    ]) {
      const response = await requestApp(path, { method: "PATCH", token, body: { branding } })
      expect(response.status).toBe(400)
    }
  })

  test("sets, keeps and clears a workspace's branding, and never answers its token secret", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`
    const branding = {
      name: "Example News",
      logoUrl: "https://example.com/logo.png",
      logoHeight: 24,
      siteUrl: "https://example.com",
      accentColor: "#0f766e",
      buttonColor: "#111827",
      fontFamily: "'Example Sans', Helvetica, sans-serif",
      footerAddress: "1 Example Street, Warsaw",
    }

    const set = await requestApp(path, { method: "PATCH", token, body: { branding } })
    const renamed = await requestApp(path, { method: "PATCH", token, body: { name: "Renamed" } })
    const cleared = await requestApp(path, { method: "PATCH", token, body: { branding: null } })

    expect(await set.json()).toMatchObject({ branding })
    const renamedBody = (await renamed.json()) as Record<string, unknown>
    expect(renamedBody).toMatchObject({ name: "Renamed", branding })
    expect(renamedBody).not.toHaveProperty("tokenSecret")
    expect(await cleared.json()).toMatchObject({ branding: {} })
  })

  test("refuses an invalid public domain, the app's own host and a redirect that is not HTTPS", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`

    for (const body of [
      { publicDomain: "https://news.example.com" },
      { publicDomain: "news.example.com/page" },
      { publicDomain: "localhost" },
      { publicDomain: new URL(env.BETTER_AUTH_URL).hostname },
      { confirmRedirectUrl: "http://example.com/thanks" },
    ]) {
      const response = await requestApp(path, { method: "PATCH", token, body })
      expect(response.status).toBe(400)
    }
  })

  test("sets a public domain in lowercase, refuses a taken one and clears it", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`
    const publicDomain = `${other.workspace.slug}.news.example.com`
    await db.update(workspaces).set({ publicDomain }).where(eq(workspaces.id, other.workspace.id))

    const set = await requestApp(path, {
      method: "PATCH",
      token,
      body: {
        publicDomain: ` News.${fixture.workspace.slug}.example.com `,
        confirmRedirectUrl: "https://example.com/thanks",
      },
    })
    const taken = await requestApp(path, { method: "PATCH", token, body: { publicDomain } })
    const cleared = await requestApp(path, {
      method: "PATCH",
      token,
      body: { publicDomain: null, confirmRedirectUrl: null },
    })

    expect(set.status).toBe(200)
    expect(await set.json()).toMatchObject({
      publicDomain: `news.${fixture.workspace.slug}.example.com`,
      confirmRedirectUrl: "https://example.com/thanks",
    })
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({
      message: "Another workspace uses this domain. Choose another public domain.",
    })
    expect(await cleared.json()).toMatchObject({ publicDomain: null, confirmRedirectUrl: null })
  })

  test("sets a marketing domain and clears it", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`

    const set = await requestApp(path, {
      method: "PATCH",
      token,
      body: { marketingDomain: ` News.${fixture.workspace.slug}.example.com ` },
    })
    const cleared = await requestApp(path, {
      method: "PATCH",
      token,
      body: { marketingDomain: null },
    })

    expect(set.status).toBe(200)
    expect(await set.json()).toMatchObject({
      marketingDomain: `news.${fixture.workspace.slug}.example.com`,
    })
    expect(await cleared.json()).toMatchObject({ marketingDomain: null })
  })

  test("refuses a marketing domain on the app's own host or with a scheme", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`

    for (const body of [
      { marketingDomain: "https://news.example.com" },
      { marketingDomain: new URL(env.BETTER_AUTH_URL).hostname },
    ]) {
      const response = await requestApp(path, { method: "PATCH", token, body })
      expect(response.status).toBe(400)
    }
  })

  test("lets only a person set the senders", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await signUpTestPerson()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const senders = {
      transactionalFrom: "Example <hello@example.com>",
      transactionalReplyTo: "support@example.com",
      marketingFrom: "Example News <news@news.example.com>",
      marketingReplyTo: "hello@example.com",
    }

    const byKey = await requestApp(`/v1/workspaces/${fixture.workspace.slug}/senders`, {
      method: "PATCH",
      token,
      body: senders,
    })
    // The workspace update takes no sender, so a key's attempt there changes nothing.
    await requestApp(`/v1/workspaces/${fixture.workspace.slug}`, {
      method: "PATCH",
      token,
      body: { transactionalFrom: "Other <hello@other.example>" },
    })
    async function getSenders() {
      return requireRow(
        await db
          .select({
            transactionalFrom: workspaces.transactionalFrom,
            transactionalReplyTo: workspaces.transactionalReplyTo,
            marketingFrom: workspaces.marketingFrom,
            marketingReplyTo: workspaces.marketingReplyTo,
          })
          .from(workspaces)
          .where(eq(workspaces.id, fixture.workspace.id))
          .limit(1),
      )
    }
    const afterKey = await getSenders()

    async function setSenders(body: Record<string, string | null>) {
      return await requestRpc("workspaces/updateSenders", person.cookie, {
        workspace: fixture.workspace.id,
        ...body,
      })
    }

    const set = await setSenders(senders)
    const cleared = await setSenders({ marketingFrom: null })
    const invalid = await setSenders({ marketingFrom: "not an address" })

    expect(byKey.status).toBe(403)
    expect(afterKey.transactionalFrom).toBeNull()
    expect(set.status).toBe(200)
    expect(invalid.status).toBe(400)
    expect(await getSenders()).toMatchObject({
      ...senders,
      marketingFrom: null,
    })
    expect(cleared.status).toBe(200)
  })

  test("refuses a domain another workspace holds in either column", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`
    const publicDomain = `${other.workspace.slug}.email.example.com`
    const marketingDomain = `${other.workspace.slug}.news.example.com`
    await db
      .update(workspaces)
      .set({ publicDomain, marketingDomain })
      .where(eq(workspaces.id, other.workspace.id))

    const asMarketing = await requestApp(path, {
      method: "PATCH",
      token,
      body: { marketingDomain: publicDomain },
    })
    const asPublic = await requestApp(path, {
      method: "PATCH",
      token,
      body: { publicDomain: marketingDomain },
    })
    const own = await requestApp(path, {
      method: "PATCH",
      token,
      body: {
        publicDomain: `${fixture.workspace.slug}.example.com`,
        marketingDomain: `${fixture.workspace.slug}.example.com`,
      },
    })

    expect(asMarketing.status).toBe(409)
    expect(await asMarketing.json()).toMatchObject({
      message: "Another workspace uses this domain. Choose another marketing domain.",
    })
    expect(asPublic.status).toBe(409)
    expect(await asPublic.json()).toMatchObject({
      message: "Another workspace uses this domain. Choose another public domain.",
    })
    expect(own.status).toBe(200)
  })

  test("refuses a key without the admin scope renaming its workspace", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["send"])

    const response = await requestApp(`/v1/workspaces/${fixture.workspace.slug}`, {
      method: "PATCH",
      token,
      body: { name: "Not allowed" },
    })

    expect(response.status).toBe(403)
  })
})
