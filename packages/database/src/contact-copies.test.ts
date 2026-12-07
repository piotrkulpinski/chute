import { describe, expect, test } from "bun:test"
import { createCopiedContact, optOutCopiedContact } from "./contact-copies"
import { db } from "./index"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace } from "./test-workspace"

const EMAIL = "reader@example.com"

/** A workspace with a newsletter topic, as a copy names it. */
async function createFixture() {
  return await createTestWorkspace(async fixture => {
    const topic = await db.topic.create({
      data: {
        workspaceId: fixture.workspace.id,
        key: "newsletter",
        name: "Newsletter",
        kind: "marketing",
      },
    })
    return { ...fixture, workspaceId: fixture.workspace.id, topics: [topic] }
  })
}

describe.skipIf(skipWithoutPostgres)("createCopiedContact", () => {
  test("answers exists for an address stored since the copy read it, and changes nothing", async () => {
    await using fixture = await createFixture()
    const stored = await db.contact.create({
      data: { workspaceId: fixture.workspaceId, email: EMAIL, firstName: "Ann" },
    })

    const outcome = await createCopiedContact({
      workspaceId: fixture.workspaceId,
      contact: { email: EMAIL, firstName: "Bob", properties: {}, status: "subscribed" },
      topics: fixture.topics,
      source: "import",
    })

    expect(outcome).toBe("exists")
    expect(await db.contact.findUniqueOrThrow({ where: { id: stored.id } })).toEqual(stored)
    expect(await db.consent.count({ where: { workspaceId: fixture.workspaceId } })).toBe(0)
    expect(await db.subscription.count({ where: { workspaceId: fixture.workspaceId } })).toBe(0)
  })
})

describe.skipIf(skipWithoutPostgres)("optOutCopiedContact", () => {
  test("opts a stored contact out of the topics and answers false for an unknown address", async () => {
    await using fixture = await createFixture()
    const contact = await db.contact.create({
      data: { workspaceId: fixture.workspaceId, email: EMAIL },
    })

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
    expect(await db.subscription.findMany({ where: { contactId: contact.id } })).toMatchObject([
      { status: "unsubscribed", source: "api" },
    ])
    expect(await db.contact.findUniqueOrThrow({ where: { id: contact.id } })).toEqual(contact)
  })
})
