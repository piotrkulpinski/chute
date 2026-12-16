import { describe, expect, test } from "bun:test"
import { and, eq } from "drizzle-orm"
import { createContact } from "./contacts"
import { db, requireRow } from "./index"
import {
  contacts as contactTable,
  events,
  subscriptions,
  suppressionRemovals,
  suppressions as suppressionTable,
  topics,
  users,
  workspaces,
} from "./schema"
import { findSuppression } from "./suppression-checks"
import { createSuppression, listSuppressions, removeSuppression } from "./suppressions"
import { createTestDomain } from "./test-address-checks"
import { createTestMessage } from "./test-messages"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace } from "./test-workspace"

/** A user to remove suppressions as, deleted when the test ends. */
async function createTestUser() {
  const user = requireRow(
    await db
      .insert(users)
      .values({ name: "Test person", email: `person-${crypto.randomUUID()}@example.com` })
      .returning(),
  )

  return {
    user,
    [Symbol.asyncDispose]: async () => {
      await db.delete(users).where(eq(users.id, user.id))
    },
  }
}

describe.skipIf(skipWithoutPostgres)("removeSuppression", () => {
  test("removes nothing and logs nothing for a suppression of another workspace", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    await using person = await createTestUser()
    const suppression = requireRow(
      await db
        .insert(suppressionTable)
        .values({ workspaceId: other.workspace.id, email: "reader@example.com", reason: "bounce" })
        .returning(),
    )

    const removal = await removeSuppression({
      workspaceId: fixture.workspace.id,
      id: suppression.id,
      note: "Mailbox fixed",
      userId: person.user.id,
    })

    expect(removal).toBeUndefined()
    expect(await db.$count(suppressionTable, eq(suppressionTable.id, suppression.id))).toBe(1)
    expect(
      await db.$count(
        suppressionRemovals,
        eq(suppressionRemovals.workspaceId, fixture.workspace.id),
      ),
    ).toBe(0)
  })

  test("logs one removal when two removals of one suppression race", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await createTestUser()
    const workspaceId = fixture.workspace.id
    const suppression = requireRow(
      await db
        .insert(suppressionTable)
        .values({ workspaceId, email: "reader@example.com", reason: "bounce" })
        .returning(),
    )
    const options = { workspaceId, id: suppression.id, note: "Fixed", userId: person.user.id }

    const results = await Promise.all([removeSuppression(options), removeSuppression(options)])

    expect(results.filter(Boolean)).toHaveLength(1)
    expect(
      await db.$count(suppressionRemovals, eq(suppressionRemovals.workspaceId, workspaceId)),
    ).toBe(1)
  })

  test("removes a suppression a creation raised to a complaint meanwhile as a complaint", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await createTestUser()
    const workspaceId = fixture.workspace.id
    const suppression = requireRow(
      await db
        .insert(suppressionTable)
        .values({ workspaceId, email: "reader@example.com", reason: "bounce" })
        .returning(),
    )
    let removal: ReturnType<typeof removeSuppression> | undefined

    // The raise holds the row while the removal starts, then commits.
    await db.transaction(async transaction => {
      await transaction
        .update(suppressionTable)
        .set({ reason: "complaint" })
        .where(eq(suppressionTable.id, suppression.id))
      removal = removeSuppression({
        workspaceId,
        id: suppression.id,
        note: "Fixed",
        userId: person.user.id,
      })
      await Bun.sleep(200)
    })

    expect(await removal).toMatchObject({ suppressionReason: "complaint" })
    const contact = requireRow(
      await db
        .select()
        .from(contactTable)
        .where(
          and(
            eq(contactTable.workspaceId, workspaceId),
            eq(contactTable.email, "reader@example.com"),
          ),
        )
        .limit(1),
    )
    expect(contact.status).toBe("complained")
  })

  test("removes the suppression, logs who removed it and why, and reactivates the contact", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await createTestUser()
    const workspaceId = fixture.workspace.id
    const contact = requireRow(
      await db
        .insert(contactTable)
        .values({ workspaceId, email: "reader@example.com", status: "bounced" })
        .returning(),
    )
    const suppression = requireRow(
      await db
        .insert(suppressionTable)
        .values({ workspaceId, email: "reader@example.com", reason: "bounce" })
        .returning(),
    )

    const removal = await removeSuppression({
      workspaceId,
      id: suppression.id,
      note: "The reader fixed their mailbox",
      userId: person.user.id,
    })

    expect(removal).toMatchObject({
      email: "reader@example.com",
      suppressionReason: "bounce",
      suppressedAt: suppression.createdAt,
      note: "The reader fixed their mailbox",
      removedById: person.user.id,
    })
    expect(await db.$count(suppressionTable, eq(suppressionTable.workspaceId, workspaceId))).toBe(0)
    expect(
      await db.$count(suppressionRemovals, eq(suppressionRemovals.workspaceId, workspaceId)),
    ).toBe(1)
    const stored = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, contact.id)).limit(1),
    )
    expect(stored.status).toBe("active")
  })

  test("keeps a complained contact complained, with its unsubscribed topics, after the removal", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await createTestUser()
    const workspaceId = fixture.workspace.id
    const contact = requireRow(
      await db
        .insert(contactTable)
        .values({ workspaceId, email: "reader@example.com", status: "complained" })
        .returning(),
    )
    const topic = requireRow(
      await db
        .insert(topics)
        .values({ workspaceId, key: "news", name: "News", kind: "marketing" })
        .returning(),
    )
    await db.insert(subscriptions).values({
      workspaceId,
      contactId: contact.id,
      topicId: topic.id,
      status: "unsubscribed",
      source: "complaint",
    })
    const suppression = requireRow(
      await db
        .insert(suppressionTable)
        .values({ workspaceId, email: "reader@example.com", reason: "complaint" })
        .returning(),
    )

    await removeSuppression({
      workspaceId,
      id: suppression.id,
      note: "Asked by email",
      userId: person.user.id,
    })

    const row = requireRow(
      await db.select().from(subscriptions).where(eq(subscriptions.contactId, contact.id)).limit(1),
    )
    expect(row).toMatchObject({ status: "unsubscribed", source: "complaint" })
    const stored = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, contact.id)).limit(1),
    )
    expect(stored.status).toBe("complained")
  })

  test("keeps the opt-out of a complaint when the address has no contact yet", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await createTestUser()
    const workspaceId = fixture.workspace.id
    const suppression = requireRow(
      await db
        .insert(suppressionTable)
        .values({ workspaceId, email: "reader@example.com", reason: "complaint" })
        .returning(),
    )

    await removeSuppression({
      workspaceId,
      id: suppression.id,
      note: "Asked by email",
      userId: person.user.id,
    })

    const stored = requireRow(
      await db
        .select()
        .from(contactTable)
        .where(
          and(
            eq(contactTable.workspaceId, workspaceId),
            eq(contactTable.email, "reader@example.com"),
          ),
        )
        .limit(1),
    )
    expect(stored.status).toBe("complained")
  })

  test("creates no contact when a bounce or a manual suppression is removed", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await createTestUser()
    const workspaceId = fixture.workspace.id
    const suppressions = await db
      .insert(suppressionTable)
      .values([
        { workspaceId, email: "bounced@example.com", reason: "bounce" },
        { workspaceId, email: "manual@example.com", reason: "manual" },
      ])
      .returning()

    for (const suppression of suppressions) {
      await removeSuppression({
        workspaceId,
        id: suppression.id,
        note: "Fixed",
        userId: person.user.id,
      })
    }

    expect(await db.$count(contactTable, eq(contactTable.workspaceId, workspaceId))).toBe(0)
  })

  test("keeps the log when the person's account is deleted", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const user = requireRow(
      await db
        .insert(users)
        .values({ name: "Gone", email: `gone-${crypto.randomUUID()}@example.com` })
        .returning(),
    )
    const suppression = requireRow(
      await db
        .insert(suppressionTable)
        .values({ workspaceId, email: "reader@example.com", reason: "bounce" })
        .returning(),
    )

    await removeSuppression({ workspaceId, id: suppression.id, note: "Fixed", userId: user.id })
    await db.delete(users).where(eq(users.id, user.id))

    const removal = requireRow(
      await db
        .select()
        .from(suppressionRemovals)
        .where(eq(suppressionRemovals.workspaceId, workspaceId))
        .limit(1),
    )
    expect(removal).toMatchObject({ note: "Fixed", removedById: null })
  })
})

describe.skipIf(skipWithoutPostgres)("listSuppressions", () => {
  test("lists newest first, searches the address and filters by reason", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    await db.insert(suppressionTable).values({
      workspaceId,
      email: "a_b@example.com",
      reason: "bounce",
      createdAt: new Date(1000),
    })
    await db.insert(suppressionTable).values({
      workspaceId,
      email: "axb@example.com",
      reason: "complaint",
      createdAt: new Date(2000),
    })

    const all = await listSuppressions({ workspaceId, page: 1, perPage: 10 })
    expect(all.data.map(row => row.email)).toEqual(["axb@example.com", "a_b@example.com"])
    expect(all.total).toBe(2)

    const searched = await listSuppressions({ workspaceId, query: "A_B", page: 1, perPage: 10 })
    expect(searched.data.map(row => row.email)).toEqual(["a_b@example.com"])

    const filtered = await listSuppressions({
      workspaceId,
      reasons: ["complaint"],
      page: 1,
      perPage: 10,
    })
    expect(filtered.data.map(row => row.email)).toEqual(["axb@example.com"])
  })
})

/** A workspace with one topic and a contact subscribed to it. */
async function createSubscribedFixture(status: "active" | "unsubscribed" = "active") {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id
    const contact = requireRow(
      await db
        .insert(contactTable)
        .values({ workspaceId, email: "reader@example.com", status })
        .returning(),
    )
    const topic = requireRow(
      await db
        .insert(topics)
        .values({
          workspaceId,
          key: "news",
          name: "News",
          kind: "notification",
          defaultSubscribed: true,
        })
        .returning(),
    )
    await db.insert(subscriptions).values({
      workspaceId,
      contactId: contact.id,
      topicId: topic.id,
      status: "subscribed",
      source: "api",
    })

    return { ...fixture, contact, topic }
  })
}

describe.skipIf(skipWithoutPostgres)("createSuppression", () => {
  test("touches no other workspace's contact at the address", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createSubscribedFixture()

    await createSuppression({
      workspaceId: fixture.workspace.id,
      email: "reader@example.com",
      reason: "complaint",
    })

    const contact = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, other.contact.id)).limit(1),
    )
    expect(contact.status).toBe("active")
    const row = requireRow(
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.contactId, other.contact.id))
        .limit(1),
    )
    expect(row.status).toBe("subscribed")
    expect(
      await db.$count(suppressionTable, eq(suppressionTable.workspaceId, other.workspace.id)),
    ).toBe(0)
  })

  test("adds a bounce beside the workspace's complaint and keeps the contact complained", async () => {
    await using fixture = await createSubscribedFixture()
    const workspaceId = fixture.workspace.id

    await createSuppression({ workspaceId, email: "reader@example.com", reason: "complaint" })
    const { suppression, created } = await createSuppression({
      workspaceId,
      email: "reader@example.com",
      reason: "bounce",
      note: "Old bounce list",
    })

    expect(created).toBe(true)
    expect(suppression).toMatchObject({ reason: "bounce", workspaceId: null })
    expect(await findSuppression(workspaceId, "reader@example.com")).toMatchObject({
      reason: "complaint",
    })
    const contact = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, fixture.contact.id)).limit(1),
    )
    expect(contact.status).toBe("complained")
  })

  test("raises a bounce to a complaint, keeps its event and applies the complaint's effects", async () => {
    await using fixture = await createSubscribedFixture()
    const workspaceId = fixture.workspace.id
    const message = await createTestMessage(workspaceId, {
      status: "bounced",
      events: [{ type: "bounce", bounceType: "permanent" }],
    })
    const event = requireRow(
      await db.select().from(events).where(eq(events.messageId, message.id)).limit(1),
    )
    await db
      .insert(suppressionTable)
      .values({ workspaceId, email: "reader@example.com", reason: "bounce", eventId: event.id })
    await db
      .update(contactTable)
      .set({ status: "bounced" })
      .where(eq(contactTable.id, fixture.contact.id))

    const { suppression, created } = await createSuppression({
      workspaceId,
      email: "reader@example.com",
      reason: "complaint",
      note: "Legacy import",
    })

    expect(created).toBe(false)
    expect(suppression).toMatchObject({
      reason: "complaint",
      note: "Legacy import",
      eventId: event.id,
    })
    const contact = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, fixture.contact.id)).limit(1),
    )
    expect(contact.status).toBe("complained")
    const row = requireRow(
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.contactId, fixture.contact.id))
        .limit(1),
    )
    expect(row).toMatchObject({ status: "unsubscribed", source: "complaint" })
  })

  test("keeps the earlier note when a raise sends none", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const options = { workspaceId, email: "reader@example.com" }
    await db
      .insert(suppressionTable)
      .values({ ...options, reason: "manual", note: "Legacy import" })

    const { suppression } = await createSuppression({ ...options, reason: "complaint" })

    expect(suppression).toMatchObject({ reason: "complaint", note: "Legacy import" })
  })

  test("adds an account-wide bounce beside a manual suppression", async () => {
    await using fixture = await createSubscribedFixture()
    const workspaceId = fixture.workspace.id
    await db
      .insert(suppressionTable)
      .values({ workspaceId, email: "reader@example.com", reason: "manual" })

    const { suppression } = await createSuppression({
      workspaceId,
      email: "reader@example.com",
      reason: "bounce",
    })

    expect(suppression).toMatchObject({ reason: "bounce", workspaceId: null })
    const contact = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, fixture.contact.id)).limit(1),
    )
    expect(contact.status).toBe("bounced")
  })

  test("keeps an unsubscribed contact unsubscribed on a bounce", async () => {
    await using fixture = await createSubscribedFixture("unsubscribed")

    await createSuppression({
      workspaceId: fixture.workspace.id,
      email: "reader@example.com",
      reason: "bounce",
    })

    const contact = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, fixture.contact.id)).limit(1),
    )
    expect(contact.status).toBe("unsubscribed")
  })

  test("stores one suppression when two creations of an address race", async () => {
    await using fixture = await createTestWorkspace()
    const options = {
      workspaceId: fixture.workspace.id,
      email: "reader@example.com",
      reason: "complaint" as const,
    }

    const results = await Promise.all([createSuppression(options), createSuppression(options)])

    expect(results.filter(result => result.created)).toHaveLength(1)
    expect(
      await db.$count(suppressionTable, eq(suppressionTable.workspaceId, fixture.workspace.id)),
    ).toBe(1)
  })

  test("marks a contact bounced on a bounce, and leaves its subscriptions", async () => {
    await using fixture = await createSubscribedFixture()

    const { suppression, created } = await createSuppression({
      workspaceId: fixture.workspace.id,
      email: " Reader@Example.com ",
      reason: "bounce",
    })

    expect(created).toBe(true)
    expect(suppression).toMatchObject({ email: "reader@example.com", reason: "bounce" })
    const contact = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, fixture.contact.id)).limit(1),
    )
    expect(contact.status).toBe("bounced")
    const row = requireRow(
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.contactId, fixture.contact.id))
        .limit(1),
    )
    expect(row.status).toBe("subscribed")
  })

  test("marks a contact complained on a complaint and unsubscribes it from every topic", async () => {
    await using fixture = await createSubscribedFixture()
    const workspaceId = fixture.workspace.id
    const other = requireRow(
      await db
        .insert(topics)
        .values({ workspaceId, key: "digest", name: "Digest", kind: "marketing" })
        .returning(),
    )

    await createSuppression({ workspaceId, email: "reader@example.com", reason: "complaint" })

    const contact = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, fixture.contact.id)).limit(1),
    )
    expect(contact.status).toBe("complained")
    const rows = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.contactId, fixture.contact.id))
    expect(rows).toHaveLength(2)
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          topicId: fixture.topic.id,
          status: "unsubscribed",
          source: "complaint",
        }),
        expect.objectContaining({ topicId: other.id, status: "unsubscribed", source: "complaint" }),
      ]),
    )
  })

  test("makes a contact created later start complained after a complaint", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id

    await createSuppression({ workspaceId, email: "reader@example.com", reason: "complaint" })
    const contact = await createContact(workspaceId, { email: "reader@example.com" })

    expect(contact).toMatchObject({ contact: { status: "complained" } })
  })
})

describe.skipIf(skipWithoutPostgres)("account-wide bounces", () => {
  test("suppress the address in every workspace and mark its contacts bounced there", async () => {
    await using source = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const email = `reader@${createTestDomain()}`
    await createContact(other.workspace.id, { email })

    await createSuppression({ workspaceId: source.workspace.id, email, reason: "bounce" })

    expect(await findSuppression(other.workspace.id, email)).toMatchObject({
      reason: "bounce",
      workspaceId: null,
    })
    const contact = requireRow(
      await db
        .select()
        .from(contactTable)
        .where(and(eq(contactTable.workspaceId, other.workspace.id), eq(contactTable.email, email)))
        .limit(1),
    )
    expect(contact.status).toBe("bounced")
    const listed = await listSuppressions({ workspaceId: other.workspace.id, page: 1, perPage: 50 })
    expect(listed.data.map(suppression => suppression.email)).toContain(email)
  })

  test("keep a complaint in its own workspace", async () => {
    await using source = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const email = `reader@${createTestDomain()}`

    await createSuppression({ workspaceId: source.workspace.id, email, reason: "complaint" })

    expect(await findSuppression(source.workspace.id, email)).toMatchObject({
      reason: "complaint",
    })
    expect(await findSuppression(other.workspace.id, email)).toBeUndefined()
  })

  test("lift in every workspace when a person removes one, with the log row account-wide", async () => {
    await using source = await createTestWorkspace()
    await using other = await createTestWorkspace()
    await using person = await createTestUser()
    const email = `reader@${createTestDomain()}`
    await createContact(source.workspace.id, { email })
    await createContact(other.workspace.id, { email })
    const { suppression } = await createSuppression({
      workspaceId: source.workspace.id,
      email,
      reason: "bounce",
    })

    const removal = await removeSuppression({
      workspaceId: other.workspace.id,
      id: suppression.id,
      note: "Mailbox fixed",
      userId: person.user.id,
    })

    expect(removal).toMatchObject({ workspaceId: null, email, suppressionReason: "bounce" })
    expect(await findSuppression(source.workspace.id, email)).toBeUndefined()
    const contacts = await db.select().from(contactTable).where(eq(contactTable.email, email))
    expect(contacts.map(contact => contact.status)).toEqual(["active", "active"])
    if (!removal) throw new Error("Missing suppression removal")
    await db.delete(suppressionRemovals).where(eq(suppressionRemovals.id, removal.id))
  })

  test("keep a contact bounced when a person removes the workspace's manual suppression", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await createTestUser()
    const workspaceId = fixture.workspace.id
    const email = `reader@${createTestDomain()}`
    await createContact(workspaceId, { email })
    const manual = requireRow(
      await db
        .insert(suppressionTable)
        .values({ workspaceId, email, reason: "manual" })
        .returning(),
    )
    await createSuppression({ workspaceId, email, reason: "bounce" })

    const removal = await removeSuppression({
      workspaceId,
      id: manual.id,
      note: "Added by mistake",
      userId: person.user.id,
    })

    expect(removal).toMatchObject({ suppressionReason: "manual" })
    const contact = requireRow(
      await db
        .select()
        .from(contactTable)
        .where(and(eq(contactTable.workspaceId, workspaceId), eq(contactTable.email, email)))
        .limit(1),
    )
    expect(contact.status).toBe("bounced")
  })

  test("lift a bounce everywhere but in a workspace whose own suppression still covers it", async () => {
    await using source = await createTestWorkspace()
    await using other = await createTestWorkspace()
    await using person = await createTestUser()
    const email = `reader@${createTestDomain()}`
    await createContact(source.workspace.id, { email })
    await createContact(other.workspace.id, { email })
    const { suppression } = await createSuppression({
      workspaceId: source.workspace.id,
      email,
      reason: "bounce",
    })
    await db
      .insert(suppressionTable)
      .values({ workspaceId: other.workspace.id, email, reason: "manual" })

    const removal = await removeSuppression({
      workspaceId: source.workspace.id,
      id: suppression.id,
      note: "Mailbox fixed",
      userId: person.user.id,
    })

    const statuses = await db
      .select({ workspaceId: contactTable.workspaceId, status: contactTable.status })
      .from(contactTable)
      .where(eq(contactTable.email, email))
    expect(statuses).toContainEqual({ workspaceId: source.workspace.id, status: "active" })
    expect(statuses).toContainEqual({ workspaceId: other.workspace.id, status: "bounced" })
    if (!removal) throw new Error("Missing suppression removal")
    await db.delete(suppressionRemovals).where(eq(suppressionRemovals.id, removal.id))
  })

  test("outlive the workspace whose mail bounced", async () => {
    const email = `reader@${createTestDomain()}`
    const source = await createTestWorkspace()
    const { suppression } = await createSuppression({
      workspaceId: source.workspace.id,
      email,
      reason: "bounce",
    })

    await db.delete(workspaces).where(eq(workspaces.id, source.workspace.id))

    try {
      expect(
        (
          await db
            .select()
            .from(suppressionTable)
            .where(eq(suppressionTable.id, suppression.id))
            .limit(1)
        )[0],
      ).toMatchObject({
        sourceWorkspaceId: null,
      })
    } finally {
      await db.delete(suppressionTable).where(eq(suppressionTable.id, suppression.id))
    }
  })
})
