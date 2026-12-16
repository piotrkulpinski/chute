import { describe, expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { createCopiedContact, optOutCopiedContact } from "./contact-copies"
import { db, requireRow } from "./index"
import { consents, contacts, subscriptions, topics } from "./schema"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace } from "./test-workspace"

const EMAIL = "reader@example.com"

/** A workspace with a newsletter topic, as a copy names it. */
async function createFixture() {
  return await createTestWorkspace(async fixture => {
    const topic = requireRow(
      await db
        .insert(topics)
        .values({
          workspaceId: fixture.workspace.id,
          key: "newsletter",
          name: "Newsletter",
          kind: "marketing",
        })
        .returning(),
    )
    return { ...fixture, workspaceId: fixture.workspace.id, topics: [topic] }
  })
}

describe.skipIf(skipWithoutPostgres)("createCopiedContact", () => {
  test("answers exists for an address stored since the copy read it, and changes nothing", async () => {
    await using fixture = await createFixture()
    const stored = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId: fixture.workspaceId, email: EMAIL, firstName: "Ann" })
        .returning(),
    )

    const outcome = await createCopiedContact({
      workspaceId: fixture.workspaceId,
      contact: { email: EMAIL, firstName: "Bob", properties: {}, status: "subscribed" },
      topics: fixture.topics,
      source: "import",
    })

    expect(outcome).toBe("exists")
    expect(
      requireRow(await db.select().from(contacts).where(eq(contacts.id, stored.id)).limit(1)),
    ).toEqual(stored)
    expect(await db.$count(consents, eq(consents.workspaceId, fixture.workspaceId))).toBe(0)
    expect(await db.$count(subscriptions, eq(subscriptions.workspaceId, fixture.workspaceId))).toBe(
      0,
    )
  })
})

describe.skipIf(skipWithoutPostgres)("optOutCopiedContact", () => {
  test("opts a stored contact out of the topics and answers false for an unknown address", async () => {
    await using fixture = await createFixture()
    const contact = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId: fixture.workspaceId, email: EMAIL })
        .returning(),
    )

    const stored = await optOutCopiedContact(
      fixture.workspaceId,
      "Reader@Example.com",
      fixture.topics,
    )
    const unknown = await optOutCopiedContact(
      fixture.workspaceId,
      "nobody@example.com",
      fixture.topics,
    )

    expect(stored).toBe(true)
    expect(unknown).toBe(false)
    expect(
      await db.select().from(subscriptions).where(eq(subscriptions.contactId, contact.id)),
    ).toMatchObject([{ status: "unsubscribed", source: "api" }])
    expect(
      requireRow(await db.select().from(contacts).where(eq(contacts.id, contact.id)).limit(1)),
    ).toEqual(contact)
  })
})
