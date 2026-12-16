import { describe, expect, test } from "bun:test"
import {
  type ContactPropertyOperator,
  resolveContactPropertyConditions,
} from "@chute/core/contact-properties"
import { and, eq } from "drizzle-orm"
import {
  createContactProperty,
  deleteContactProperty,
  listContactProperties,
  updateContactProperty,
} from "./contact-properties"
import {
  createContact,
  deleteContact,
  findContact,
  getContactsByEmails,
  listAllContacts,
  listContacts,
  upsertContact,
  upsertContacts,
} from "./contacts"
import { db, requireRow } from "./index"
import { contactProperties, contacts as contactTable, messages, suppressions } from "./schema"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace } from "./test-workspace"

/** A test workspace with a plan, a seat count, a renewal date and a company. */
async function createSchemaWorkspace() {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id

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
    await createContactProperty({
      workspaceId,
      name: "renews_on",
      type: "date",
      label: "Renews on",
      options: [],
    })
    await createContactProperty({
      workspaceId,
      name: "company",
      type: "string",
      label: "Company",
      options: [],
    })

    return { ...fixture, workspaceId }
  })
}

async function upsertOrThrow(workspaceId: string, input: Parameters<typeof upsertContact>[1]) {
  const result = await upsertContact(workspaceId, input)
  if ("issues" in result) throw new Error(JSON.stringify(result.issues))
  return result
}

describe.skipIf(skipWithoutPostgres)("createContact", () => {
  test("stores the normalized address, the names, the source and the checked properties", async () => {
    await using fixture = await createSchemaWorkspace()

    const result = await createContact(fixture.workspaceId, {
      email: " Jane@Example.com ",
      firstName: "Jane",
      properties: { plan: "pro", renews_on: "2027-01-31" },
      source: "signup-form",
    })

    expect(result).toMatchObject({
      isNew: true,
      contact: {
        email: "jane@example.com",
        firstName: "Jane",
        lastName: null,
        status: "active",
        source: "signup-form",
        properties: { plan: "pro", renews_on: "2027-01-31T00:00:00.000Z" },
      },
    })
  })

  test("answers exists for an address the workspace has, and changes nothing", async () => {
    await using fixture = await createSchemaWorkspace()
    await createContact(fixture.workspaceId, { email: "jane@example.com", firstName: "Jane" })

    const second = await createContact(fixture.workspaceId, {
      email: "JANE@example.com",
      firstName: "Other",
    })

    expect(second).toEqual({ exists: true })
    expect((await findContact({ ...fixture, contact: "jane@example.com" }))?.firstName).toBe("Jane")
  })

  test("refuses properties that break the schema and stores nothing", async () => {
    await using fixture = await createSchemaWorkspace()

    const result = await createContact(fixture.workspaceId, {
      email: "jane@example.com",
      properties: { plan: "enterprise", seats: "two", country: "PL" },
    })

    expect(result).toEqual({
      issues: [
        { property: "plan", message: expect.any(String) },
        { property: "seats", message: expect.any(String) },
        { property: "country", message: expect.any(String) },
      ],
    })
    expect(await db.$count(contactTable, eq(contactTable.workspaceId, fixture.workspaceId))).toBe(0)
  })
})

describe.skipIf(skipWithoutPostgres)("upsertContact", () => {
  test("creates the contact once, and a repeat changes nothing, not even updatedAt", async () => {
    await using fixture = await createSchemaWorkspace()
    const input = { email: "jane@example.com", firstName: "Jane", properties: { plan: "pro" } }

    const first = await upsertOrThrow(fixture.workspaceId, input)
    const second = await upsertOrThrow(fixture.workspaceId, { ...input, email: "Jane@Example.com" })

    expect(first.isNew).toBe(true)
    expect(second.isNew).toBe(false)
    expect(second.contact).toEqual(first.contact)
    expect(await db.$count(contactTable, eq(contactTable.workspaceId, fixture.workspaceId))).toBe(1)
  })

  test("merges properties, keeps fields left out and clears fields set to null", async () => {
    await using fixture = await createSchemaWorkspace()
    await upsertOrThrow(fixture.workspaceId, {
      email: "jane@example.com",
      firstName: "Jane",
      lastName: "Doe",
      properties: { plan: "free", seats: 2, company: "Acme" },
      source: "signup-form",
    })

    const { contact } = await upsertOrThrow(fixture.workspaceId, {
      email: "jane@example.com",
      lastName: null,
      properties: { plan: "pro", company: null },
      source: "import",
    })

    expect(contact).toMatchObject({
      firstName: "Jane",
      lastName: null,
      source: "signup-form",
      properties: { plan: "pro", seats: 2 },
    })
  })

  test("never changes the status", async () => {
    await using fixture = await createSchemaWorkspace()
    const { contact } = await upsertOrThrow(fixture.workspaceId, { email: "jane@example.com" })
    await db
      .update(contactTable)
      .set({ status: "unsubscribed" })
      .where(eq(contactTable.id, contact.id))

    const result = await upsertOrThrow(fixture.workspaceId, {
      email: "jane@example.com",
      firstName: "Jane",
    })

    expect(result.contact.status).toBe("unsubscribed")
  })

  test("stores one contact when two upserts of a new address race", async () => {
    await using fixture = await createSchemaWorkspace()

    const results = await Promise.all([
      upsertOrThrow(fixture.workspaceId, {
        email: "jane@example.com",
        properties: { plan: "pro" },
      }),
      upsertOrThrow(fixture.workspaceId, { email: "jane@example.com", properties: { seats: 3 } }),
    ])

    expect(results[0].contact.id).toBe(results[1].contact.id)
    const stored = await findContact({ ...fixture, contact: "jane@example.com" })
    expect(stored?.properties).toEqual({ plan: "pro", seats: 3 })
  })

  test("refuses an unknown property and leaves the stored contact as it was", async () => {
    await using fixture = await createSchemaWorkspace()
    await upsertOrThrow(fixture.workspaceId, {
      email: "jane@example.com",
      properties: { seats: 1 },
    })

    const result = await upsertContact(fixture.workspaceId, {
      email: "jane@example.com",
      properties: { seats: 5, country: "PL" },
    })

    expect(result).toHaveProperty("issues")
    const stored = await findContact({ ...fixture, contact: "jane@example.com" })
    expect(stored?.properties).toEqual({ seats: 1 })
  })
})

describe.skipIf(skipWithoutPostgres)("upsertContacts", () => {
  test("writes the valid inputs, counts creates and updates, and reports the rest by index", async () => {
    await using fixture = await createSchemaWorkspace()
    await upsertOrThrow(fixture.workspaceId, { email: "old@example.com" })

    const result = await upsertContacts(fixture.workspaceId, [
      { email: "old@example.com", firstName: "Old" },
      { email: "new@example.com", properties: { plan: "gold" } },
      { email: "new@example.com", properties: { plan: "pro" } },
    ])

    expect(result.created).toBe(1)
    expect(result.updated).toBe(1)
    expect(result.rejected).toEqual([
      { index: 1, email: "new@example.com", errors: [expect.stringContaining("plan")] },
    ])
    expect(result.contacts.map(contact => contact.email)).toEqual([
      "old@example.com",
      "new@example.com",
    ])
  })
})

describe.skipIf(skipWithoutPostgres)("a new contact at a suppressed address", () => {
  test("starts complained after a complaint and bounced after a hard bounce, through every write", async () => {
    await using fixture = await createSchemaWorkspace()
    const workspaceId = fixture.workspaceId
    await db.insert(suppressions).values([
      { workspaceId, email: "created@example.com", reason: "complaint" },
      { workspaceId, email: "upserted@example.com", reason: "bounce" },
      { workspaceId, email: "bulk-complaint@example.com", reason: "complaint" },
      { workspaceId, email: "bulk-bounce@example.com", reason: "bounce" },
      { workspaceId, email: "manual@example.com", reason: "manual" },
    ])

    const created = await createContact(workspaceId, { email: "Created@Example.com" })
    const upserted = await upsertOrThrow(workspaceId, { email: "upserted@example.com" })
    const bulk = await upsertContacts(workspaceId, [
      { email: "bulk-complaint@example.com" },
      { email: "bulk-bounce@example.com" },
      { email: "manual@example.com" },
      { email: "clean@example.com" },
    ])

    expect("contact" in created && created.contact.status).toBe("complained")
    expect(upserted.contact.status).toBe("bounced")
    expect(bulk.contacts.map(contact => contact.status)).toEqual([
      "complained",
      "bounced",
      "active",
      "active",
    ])
  })

  test("reads the suppressions of its own workspace only", async () => {
    await using fixture = await createSchemaWorkspace()
    await using other = await createTestWorkspace()
    await db
      .insert(suppressions)
      .values({ workspaceId: other.workspace.id, email: "jane@example.com", reason: "complaint" })

    const { contact } = await upsertOrThrow(fixture.workspaceId, { email: "jane@example.com" })

    expect(contact.status).toBe("active")
  })
})

describe.skipIf(skipWithoutPostgres)("findContact and getContactsByEmails", () => {
  test("find a contact by id or address only in its own workspace", async () => {
    await using own = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { contact } = await upsertOrThrow(own.workspace.id, { email: "jane@example.com" })

    expect(await findContact({ workspaceId: own.workspace.id, contact: contact.id })).toEqual(
      contact,
    )
    expect(
      await findContact({ workspaceId: own.workspace.id, contact: "JANE@example.com" }),
    ).toEqual(contact)
    expect(
      await findContact({ workspaceId: other.workspace.id, contact: contact.id }),
    ).toBeUndefined()
  })

  test("answer the known addresses in the order asked", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    await upsertOrThrow(workspaceId, { email: "a@example.com" })
    await upsertOrThrow(workspaceId, { email: "b@example.com" })

    const found = await getContactsByEmails(workspaceId, [
      "B@example.com",
      "missing@example.com",
      "a@example.com",
    ])

    expect(found.map(contact => contact.email)).toEqual(["b@example.com", "a@example.com"])
  })
})

describe.skipIf(skipWithoutPostgres)("listContacts", () => {
  async function createListWorkspace() {
    const fixture = await createSchemaWorkspace()
    const { workspaceId } = fixture
    // Separate the timestamps so the order never depends on randomly generated ids.
    await db.insert(contactTable).values([
      {
        workspaceId,
        email: "ann@example.com",
        firstName: "Ann",
        properties: {
          plan: "pro",
          seats: 10,
          renews_on: "2027-01-01T00:00:00.000Z",
          company: "Acme Corp",
        },
        createdAt: new Date(1000),
      },
      {
        workspaceId,
        email: "bob@example.com",
        properties: { plan: "free", seats: 2, renews_on: "2026-06-01T00:00:00.000Z" },
        createdAt: new Date(2000),
      },
      { workspaceId, email: "carl@example.com", status: "bounced", createdAt: new Date(3000) },
    ])

    return fixture
  }

  async function listEmails(
    workspaceId: string,
    filter: Omit<Parameters<typeof listContacts>[0], "workspaceId" | "page" | "perPage">,
  ) {
    const { data } = await listContacts({ workspaceId, page: 1, perPage: 50, ...filter })
    return data.map(contact => contact.email).toSorted()
  }

  test("pages newest first with the total", async () => {
    await using fixture = await createListWorkspace()

    const { data, total } = await listContacts({
      workspaceId: fixture.workspaceId,
      page: 1,
      perPage: 2,
    })

    expect(total).toBe(3)
    expect(data.map(contact => contact.email)).toEqual(["carl@example.com", "bob@example.com"])
    expect(data[1]?.properties).toEqual({
      plan: "free",
      seats: 2,
      renews_on: "2026-06-01T00:00:00.000Z",
    })
  })

  test("filters by status and searches the address and the name", async () => {
    await using fixture = await createListWorkspace()
    const { workspaceId } = fixture

    expect(await listEmails(workspaceId, { statuses: ["bounced"] })).toEqual(["carl@example.com"])
    expect(await listEmails(workspaceId, { query: "ANN" })).toEqual(["ann@example.com"])
    expect(await listEmails(workspaceId, { query: "%" })).toEqual([])
  })

  test("filters by each kind of property condition", async () => {
    await using fixture = await createListWorkspace()
    const { workspaceId } = fixture

    async function listWhere(condition: Parameters<typeof listContacts>[0]["conditions"]) {
      return await listEmails(workspaceId, { conditions: condition })
    }

    expect(
      await listWhere([{ property: "plan", type: "enum", operator: "eq", value: "pro" }]),
    ).toEqual(["ann@example.com"])
    // A contact without a plan counts as "not pro".
    expect(
      await listWhere([{ property: "plan", type: "enum", operator: "neq", value: "pro" }]),
    ).toEqual(["bob@example.com", "carl@example.com"])
    expect(
      await listWhere([{ property: "seats", type: "number", operator: "gte", value: 3 }]),
    ).toEqual(["ann@example.com"])
    expect(
      await listWhere([
        { property: "renews_on", type: "date", operator: "lt", value: "2026-12-03T00:00:00.000Z" },
      ]),
    ).toEqual(["bob@example.com"])
    expect(
      await listWhere([
        { property: "company", type: "string", operator: "contains", value: "acme" },
      ]),
    ).toEqual(["ann@example.com"])
    expect(await listWhere([{ property: "plan", type: "enum", operator: "notExists" }])).toEqual([
      "carl@example.com",
    ])
    expect(
      await listWhere([
        { property: "plan", type: "enum", operator: "exists" },
        { property: "seats", type: "number", operator: "lt", value: 5 },
      ]),
    ).toEqual(["bob@example.com"])
  })

  test("compares a calendar day with the whole day, whatever time a stored date holds", async () => {
    await using fixture = await createListWorkspace()
    const { workspaceId } = fixture
    await upsertOrThrow(workspaceId, {
      email: "dave@example.com",
      properties: { renews_on: "2026-06-01T15:00:00Z" },
    })
    const definitions = await listContactProperties(workspaceId)

    async function listOnDay(operator: ContactPropertyOperator) {
      const { conditions } = resolveContactPropertyConditions(definitions, [
        { property: "renews_on", operator, value: "2026-06-01" },
      ])
      return await listEmails(workspaceId, { conditions })
    }

    expect(await listOnDay("eq")).toEqual(["bob@example.com", "dave@example.com"])
    expect(await listOnDay("neq")).toEqual(["ann@example.com", "carl@example.com"])
    expect(await listOnDay("lte")).toEqual(["bob@example.com", "dave@example.com"])
    expect(await listOnDay("gt")).toEqual(["ann@example.com"])
    expect(await listOnDay("gte")).toEqual([
      "ann@example.com",
      "bob@example.com",
      "dave@example.com",
    ])
    expect(await listOnDay("lt")).toEqual([])
  })

  test("lists every match oldest first for an export", async () => {
    await using fixture = await createListWorkspace()

    const contacts = await listAllContacts({ workspaceId: fixture.workspaceId })

    expect(contacts.map(contact => contact.email)).toEqual([
      "ann@example.com",
      "bob@example.com",
      "carl@example.com",
    ])
  })
})

describe.skipIf(skipWithoutPostgres)("deleteContact", () => {
  test("deletes the contact and keeps its messages, unlinked", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const { contact } = await upsertOrThrow(workspaceId, { email: "jane@example.com" })
    const message = requireRow(
      await db
        .insert(messages)
        .values({
          workspaceId,
          contactId: contact.id,
          stream: "transactional",
          to: contact.email,
          from: "hello@example.com",
          subject: "Hi",
        })
        .returning(),
    )

    expect(await deleteContact({ workspaceId, contact: "jane@example.com" })).toEqual(contact)
    expect(await findContact({ workspaceId, contact: contact.id })).toBeUndefined()
    const [stored] = await db
      .select({ contactId: messages.contactId })
      .from(messages)
      .where(eq(messages.id, message.id))
    expect(stored?.contactId).toBeNull()
    expect(await deleteContact({ workspaceId, contact: contact.id })).toBeUndefined()
  })
})

describe.skipIf(skipWithoutPostgres)("the property schema", () => {
  test("deleting a property removes its value from every contact", async () => {
    await using fixture = await createSchemaWorkspace()
    await upsertOrThrow(fixture.workspaceId, {
      email: "jane@example.com",
      properties: { plan: "pro", seats: 3 },
    })
    const plan = requireRow(
      await db
        .select()
        .from(contactProperties)
        .where(
          and(
            eq(contactProperties.workspaceId, fixture.workspaceId),
            eq(contactProperties.name, "plan"),
          ),
        )
        .limit(1),
    )

    await deleteContactProperty({ workspaceId: fixture.workspaceId, id: plan.id })

    const stored = await findContact({ ...fixture, contact: "jane@example.com" })
    expect(stored?.properties).toEqual({ seats: 3 })
  })

  test("refuses to remove an enum option contacts still hold, and allows adding one", async () => {
    await using fixture = await createSchemaWorkspace()
    await upsertOrThrow(fixture.workspaceId, {
      email: "jane@example.com",
      properties: { plan: "pro" },
    })
    const plan = requireRow(
      await db
        .select()
        .from(contactProperties)
        .where(
          and(
            eq(contactProperties.workspaceId, fixture.workspaceId),
            eq(contactProperties.name, "plan"),
          ),
        )
        .limit(1),
    )
    const key = { workspaceId: fixture.workspaceId, id: plan.id }

    expect(await updateContactProperty({ ...key, options: ["free"] })).toEqual({
      inUse: 1,
      removed: ["pro"],
    })
    expect(
      await updateContactProperty({ ...key, options: ["free", "pro", "team"], label: "Tier" }),
    ).toMatchObject({ property: { label: "Tier", options: ["free", "pro", "team"] } })
  })
})
