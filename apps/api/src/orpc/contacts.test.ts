import { describe, expect, mock, test } from "bun:test"
import { MAX_BULK_CONTACTS } from "@chute/core/contacts"
import { db } from "@chute/database"
import { createContactProperty } from "@chute/database/contact-properties"
import { contacts } from "@chute/database/schema"
import { createTestDisposableDomain } from "@chute/database/test-address-checks"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { eq } from "drizzle-orm"
import { createTestKey, requestApp, requestJson } from "../test-api"

interface ContactBody {
  id: string
  email: string
  firstName: string | null
  properties: Record<string, unknown>
  updatedAt: string
}

interface ErrorBody {
  code: string
  message: string
  data?: { issues?: { property: string; message: string }[]; reason?: string }
}

interface BulkBody {
  created: number
  updated: number
  rejected: { index: number; email?: string; errors: string[]; reason?: string }[]
}

/** A workspace with a plan and a seat count, a `contacts` key, and its contacts path. */
async function createContactsClient() {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id
    const { token } = await createTestKey(workspaceId, ["contacts"])
    await createContactProperty({
      workspaceId,
      name: "plan",
      type: "enum",
      label: "Plan",
      options: ["free", "pro"],
    })
    await createContactProperty({
      workspaceId,
      name: "seats",
      type: "number",
      label: "Seats",
      options: [],
    })

    const path = `/v1/workspaces/${fixture.workspace.slug}/contacts`

    async function send<T>(method: string, suffix: string, body?: unknown) {
      return await requestJson<T>(`${path}${suffix}`, { method, token, body })
    }

    return { ...fixture, token, path, send }
  })
}

describe.skipIf(skipWithoutPostgres)("contact address checks", () => {
  test("answers 422 for a new contact at a refused address, and stores nothing", async () => {
    await using client = await createContactsClient()
    await using disposable = await createTestDisposableDomain()

    const created = await client.send<ErrorBody>("POST", "", { email: `jane@${disposable.domain}` })
    const upserted = await client.send<ErrorBody>("PUT", "", { email: "jane@nowhere.invalid" })

    expect(created.status).toBe(422)
    expect(created.body).toMatchObject({ code: "ADDRESS_REJECTED", data: { reason: "disposable" } })
    expect(upserted.status).toBe(422)
    expect(upserted.body.data?.reason).toBe("no_mail_host")
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspace.id))).toBe(0)
  })

  test("still updates a stored contact whose domain the checks refuse since", async () => {
    await using client = await createContactsClient()
    await db
      .insert(contacts)
      .values({ workspaceId: client.workspace.id, email: "jane@nowhere.invalid" })

    const updated = await client.send<ContactBody>("PUT", "", {
      email: "jane@nowhere.invalid",
      firstName: "Jane",
    })

    expect(updated.status).toBe(200)
  })

  test("lists refused addresses in a bulk upsert and an import by index and row, with the reason", async () => {
    await using client = await createContactsClient()
    await using disposable = await createTestDisposableDomain()

    const bulk = await client.send<BulkBody>("POST", "/bulk", {
      contacts: [
        { email: "jane@example.com" },
        { email: `john@${disposable.domain}` },
        { email: "mia@example.com", properties: { plan: "gold" } },
        { email: "noah@nowhere.invalid" },
      ],
    })
    const imported = await client.send<BulkBody & { rejected: { row: number }[] }>(
      "POST",
      "/import",
      { csv: `email\nlena@example.com\nmax@${disposable.domain}\n` },
    )

    expect(bulk.status).toBe(200)
    expect(bulk.body.created).toBe(1)
    expect(bulk.body.rejected).toEqual([
      expect.objectContaining({ index: 1, reason: "disposable" }),
      expect.objectContaining({ index: 2, email: "mia@example.com" }),
      expect.objectContaining({ index: 3, reason: "no_mail_host" }),
    ])
    expect(imported.body).toMatchObject({
      created: 1,
      rejected: [{ row: 3, email: `max@${disposable.domain}`, reason: "disposable" }],
    })
  })
})

describe.skipIf(skipWithoutPostgres)("contacts over /v1", () => {
  test("creates a contact, then answers 409 for the same address", async () => {
    await using client = await createContactsClient()

    const created = await client.send<ContactBody>("POST", "", {
      email: "Jane@Example.com",
      firstName: "Jane",
      properties: { plan: "pro" },
    })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ email: "jane@example.com", properties: { plan: "pro" } })

    const again = await client.send<ErrorBody>("POST", "", { email: "jane@example.com" })
    expect(again.status).toBe(409)
  })

  test("refuses properties that break the schema, with each issue in data", async () => {
    await using client = await createContactsClient()

    const { status, body } = await client.send<ErrorBody>("PUT", "", {
      email: "jane@example.com",
      properties: { plan: "enterprise", seats: "three", country: "PL" },
    })

    expect(status).toBe(400)
    expect(body.data?.issues?.map(issue => issue.property)).toEqual(["plan", "seats", "country"])
    expect(body.message).toContain('"free", "pro"')
  })

  test("upserts by email idempotently", async () => {
    await using client = await createContactsClient()
    const input = { email: "jane@example.com", firstName: "Jane", properties: { seats: 3 } }

    const first = await client.send<{ contact: ContactBody; created: boolean }>("PUT", "", input)
    const second = await client.send<{ contact: ContactBody; created: boolean }>("PUT", "", input)

    expect(first.status).toBe(200)
    expect(first.body.created).toBe(true)
    expect(second.body.created).toBe(false)
    expect(second.body.contact).toEqual(first.body.contact)
  })

  test("gets a contact by id or address, searches by addresses and deletes", async () => {
    await using client = await createContactsClient()
    const { body: contact } = await client.send<ContactBody>("POST", "", { email: "a@example.com" })

    expect((await client.send<ContactBody>("GET", `/${contact.id}`)).body.email).toBe(
      "a@example.com",
    )
    expect((await client.send<ContactBody>("GET", "/A%40example.com")).body.id).toBe(contact.id)

    const search = await client.send<{ data: ContactBody[] }>("POST", "/search", {
      emails: ["missing@example.com", "a@example.com"],
    })
    expect(search.body.data.map(found => found.id)).toEqual([contact.id])

    expect((await client.send("DELETE", `/${contact.id}`)).status).toBe(200)
    expect((await client.send("GET", `/${contact.id}`)).status).toBe(404)
  })

  test("lists with status and property conditions sent in the query string", async () => {
    await using client = await createContactsClient()
    await client.send("PUT", "", {
      email: "pro@example.com",
      properties: { plan: "pro", seats: 8 },
    })
    await client.send("PUT", "", {
      email: "free@example.com",
      properties: { plan: "free", seats: 1 },
    })

    const { status, body } = await client.send<{ data: ContactBody[]; total: number }>(
      "GET",
      "?status=active&where[0][property]=seats&where[0][operator]=gt&where[0][value]=2",
    )

    expect(status).toBe(200)
    expect(body.total).toBe(1)
    expect(body.data[0]?.email).toBe("pro@example.com")
  })

  test("lists each source once across the workspace, skipping contacts without one", async () => {
    await using client = await createContactsClient()
    await using other = await createTestWorkspace()
    const workspaceId = client.workspace.id
    await db.insert(contacts).values([
      { workspaceId, email: "ann@example.com", source: "hero" },
      { workspaceId, email: "ben@example.com", source: "hero" },
      { workspaceId, email: "cam@example.com", source: "footer", status: "pending" },
      { workspaceId, email: "dan@example.com" },
      { workspaceId: other.workspace.id, email: "eve@example.com", source: "import" },
    ])

    const sources = await client.send("GET", "/sources")
    expect(sources.body).toEqual({ data: ["footer", "hero"] })
  })

  test("matches any selected source and applies status to both the list and export", async () => {
    await using client = await createContactsClient()
    const workspaceId = client.workspace.id
    await db.insert(contacts).values([
      { workspaceId, email: "ann@example.com", source: "hero" },
      { workspaceId, email: "ben@example.com", source: "footer" },
      { workspaceId, email: "cam@example.com", source: "hero", status: "pending" },
      { workspaceId, email: "dan@example.com", source: "hero-banner" },
      { workspaceId, email: "eve@example.com" },
    ])

    const single = await client.send<{ data: ContactBody[] }>("GET", "?source=hero")
    expect(single.body.data.map(contact => contact.email).sort()).toEqual([
      "ann@example.com",
      "cam@example.com",
    ])

    const filter = "?source[]=hero&source[]=footer&status=active"
    const page = await client.send<{ data: ContactBody[]; total: number }>(
      "GET",
      `${filter}&perPage=1`,
    )
    expect(page.body.total).toBe(2)
    expect(page.body.data).toHaveLength(1)

    const exported = await client.send<{ csv: string; count: number }>("GET", `/export${filter}`)
    expect(exported.body.count).toBe(2)
    expect(exported.body.csv).toContain("ann@example.com")
    expect(exported.body.csv).toContain("ben@example.com")
  })

  test("refuses a condition on an unknown property or with the wrong operator", async () => {
    await using client = await createContactsClient()

    const unknown = await client.send(
      "GET",
      "?where[0][property]=country&where[0][operator]=exists",
    )
    const operator = await client.send(
      "GET",
      "?where[0][property]=plan&where[0][operator]=gt&where[0][value]=free",
    )

    expect(unknown.status).toBe(400)
    expect(operator.status).toBe(400)
  })

  test("needs the contacts scope", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["send"])

    const response = await requestApp(`/v1/workspaces/${fixture.workspace.slug}/contacts`, {
      token,
    })
    expect(response.status).toBe(403)
  })
})

describe.skipIf(skipWithoutPostgres)("POST /v1/workspaces/{workspace}/contacts/bulk", () => {
  test("upserts the batch and reports each refused contact by its index", async () => {
    await using client = await createContactsClient()

    const { status, body } = await client.send<{
      created: number
      updated: number
      rejected: { index: number; email: string; errors: string[] }[]
    }>("POST", "/bulk", {
      contacts: [
        { email: "a@example.com", properties: { plan: "pro" } },
        { email: "b@example.com", properties: { plan: "gold" } },
        { email: "a@example.com", firstName: "Ann" },
      ],
    })

    expect(status).toBe(200)
    expect(body).toMatchObject({ created: 1, updated: 1 })
    expect(body.rejected).toEqual([
      { index: 1, email: "b@example.com", errors: [expect.stringContaining("plan")] },
    ])
  })

  test(`takes ${MAX_BULK_CONTACTS} contacts and refuses one more`, async () => {
    await using client = await createContactsClient()
    function batch(size: number) {
      return Array.from({ length: size }, (_, index) => ({ email: `c${index}@example.com` }))
    }

    const full = await client.send<{ created: number }>("POST", "/bulk", {
      contacts: batch(MAX_BULK_CONTACTS),
    })
    const over = await client.send("POST", "/bulk", { contacts: batch(MAX_BULK_CONTACTS + 1) })
    const empty = await client.send("POST", "/bulk", { contacts: [] })

    expect(full.body.created).toBe(MAX_BULK_CONTACTS)
    expect(over.status).toBe(400)
    expect(empty.status).toBe(400)
  })
})

describe.skipIf(skipWithoutPostgres)("contact CSV import and export", () => {
  test("raises the idle timeout only once the caller is authenticated", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["contacts"])
    const path = `/v1/workspaces/${fixture.workspace.slug}/contacts/import`
    const timeout = mock((_request: Request, _seconds: number) => {})
    const body = { csv: "email\r\nann@example.com" }

    const refused = await requestApp(path, { method: "POST", body, server: { timeout } })
    expect(refused.status).toBe(401)
    expect(timeout).not.toHaveBeenCalled()

    const imported = await requestApp(path, { method: "POST", token, body, server: { timeout } })
    expect(imported.status).toBe(200)
    expect(timeout).toHaveBeenCalledTimes(1)
    expect(timeout.mock.calls[0]?.[1]).toBeGreaterThan(10)
  })

  test("imports through a mapping and reports bad rows by their row number", async () => {
    await using client = await createContactsClient()
    await client.send("PUT", "", { email: "old@example.com", properties: { seats: 5 } })
    const csv = [
      "Email,Name,Tier,Seats,Notes",
      "new@example.com,Ann,PRO,2,hello",
      "not-an-address,Bob,free,1,",
      "old@example.com,Old,,,",
      "c@example.com,Carl,gold,x,",
    ].join("\n")

    const { status, body } = await client.send<{
      created: number
      updated: number
      rejected: { row: number; email?: string; errors: string[] }[]
    }>("POST", "/import", {
      csv,
      mapping: {
        Email: "email",
        Name: "firstName",
        Tier: "properties.plan",
        Seats: "properties.seats",
        Notes: "skip",
      },
    })

    expect(status).toBe(200)
    expect(body).toMatchObject({ created: 1, updated: 1 })
    expect(body.rejected.map(rejection => rejection.row)).toEqual([3, 5])
    expect(body.rejected[1]?.errors).toHaveLength(2)

    const imported = await client.send<ContactBody & { source: string }>("GET", "/new@example.com")
    expect(imported.body).toMatchObject({
      firstName: "Ann",
      source: "import",
      properties: { plan: "pro", seats: 2 },
    })
    // An empty cell leaves the stored value.
    const kept = await client.send<ContactBody>("GET", "/old@example.com")
    expect(kept.body).toMatchObject({ firstName: "Old", properties: { seats: 5 } })
  })

  test("refuses a file without an email column or with a broken quote", async () => {
    await using client = await createContactsClient()

    const noEmail = await client.send<ErrorBody>("POST", "/import", { csv: "name\nAnn\n" })
    const broken = await client.send<ErrorBody>("POST", "/import", {
      csv: 'email\n"a@example.com\n',
    })

    expect(noEmail.status).toBe(400)
    expect(noEmail.body.message).toBe("Map one column to email.")
    expect(broken.status).toBe(400)
  })

  test("exports the filtered contacts as CSV that imports back", async () => {
    await using client = await createContactsClient()
    await client.send("PUT", "", { email: "a@example.com", properties: { plan: "pro", seats: 2 } })
    await client.send("PUT", "", { email: "b@example.com", properties: { plan: "free" } })

    const { status, body } = await client.send<{ csv: string; count: number }>(
      "GET",
      "/export?where[0][property]=plan&where[0][operator]=eq&where[0][value]=pro",
    )

    expect(status).toBe(200)
    expect(body.count).toBe(1)
    expect(body.csv.split("\r\n")[0]).toBe(
      "email,first_name,last_name,status,source,created_at,plan,seats",
    )
    expect(body.csv).toContain("a@example.com,,,active,,")
    expect(body.csv).not.toContain("b@example.com")
  })
})

describe.skipIf(skipWithoutPostgres)("contact properties over /v1", () => {
  test("an admin key manages the schema, and a contacts key only reads it", async () => {
    await using fixture = await createTestWorkspace()
    const path = `/v1/workspaces/${fixture.workspace.slug}/contact-properties`
    const admin = await createTestKey(fixture.workspace.id, ["admin"])
    const reader = await createTestKey(fixture.workspace.id, ["contacts"])

    const created = await requestApp(path, {
      method: "POST",
      token: admin.token,
      body: { name: "plan", type: "enum", label: "Plan", options: ["free", "pro"] },
    })
    expect(created.status).toBe(201)
    const { id } = (await created.json()) as { id: string }

    const duplicate = await requestApp(path, {
      method: "POST",
      token: admin.token,
      body: { name: "plan", type: "string", label: "Plan" },
    })
    expect(duplicate.status).toBe(409)

    const renamed = await requestApp(`${path}/${id}`, {
      method: "PATCH",
      token: admin.token,
      body: { label: "Tier" },
    })
    expect(((await renamed.json()) as { label: string }).label).toBe("Tier")

    const listed = await requestApp(path, { token: reader.token })
    expect(((await listed.json()) as { data: unknown[] }).data).toHaveLength(1)

    const refused = await requestApp(`${path}/${id}`, { method: "DELETE", token: reader.token })
    expect(refused.status).toBe(403)

    const deleted = await requestApp(`${path}/${id}`, { method: "DELETE", token: admin.token })
    expect(deleted.status).toBe(200)
  })

  test("refuses a bad name, an enum without options and options on another type", async () => {
    await using fixture = await createTestWorkspace()
    const path = `/v1/workspaces/${fixture.workspace.slug}/contact-properties`
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])

    for (const body of [
      { name: "First Name", type: "string", label: "First name" },
      { name: "plan", type: "enum", label: "Plan" },
      { name: "seats", type: "number", label: "Seats", options: ["1"] },
      { name: "tier", type: "enum", label: "Tier", options: ["pro", "Pro"] },
    ]) {
      const response = await requestApp(path, { method: "POST", token, body })
      expect(response.status).toBe(400)
    }
  })

  test("refuses options on a property of another type when it changes", async () => {
    await using fixture = await createTestWorkspace()
    const path = `/v1/workspaces/${fixture.workspace.slug}/contact-properties`
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const created = await requestApp(path, {
      method: "POST",
      token,
      body: { name: "seats", type: "number", label: "Seats" },
    })
    const { id } = (await created.json()) as { id: string }

    const response = await requestApp(`${path}/${id}`, {
      method: "PATCH",
      token,
      body: { options: ["1", "2"] },
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ message: "Only an enum property takes options." })
  })
})
