import { describe, expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { db, requireRow } from "./index"
import { contacts, subscriptions as subscriptionTable, topics } from "./schema"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestTopics, getOnlySubscription } from "./test-topics"
import { createTestWorkspace, expectUniqueViolation } from "./test-workspace"
import {
  createTopic,
  deleteTopic,
  findTopicByKey,
  listContactSubscriptions,
  listTopics,
  setContactSubscriptions,
  unsubscribeFromEveryTopic,
  updateTopic,
} from "./topics"

/** A workspace with an opt-in topic, a default-on topic and an active contact. */
async function createFixture() {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id
    const { newsletter: optIn, weeklyReport: defaultOn } = await createTestTopics(workspaceId)
    const contact = requireRow(
      await db.insert(contacts).values({ workspaceId, email: "reader@example.com" }).returning(),
    )

    return { fixture, workspaceId, optIn, defaultOn, contact }
  })
}

/** Each topic key with whether the contact counts as subscribed to it. */
async function getSubscribedKeys(workspaceId: string, contactId: string) {
  const contact = requireRow(
    await db.select().from(contacts).where(eq(contacts.id, contactId)).limit(1),
  )
  const subscriptions = await listContactSubscriptions(workspaceId, contact)

  return Object.fromEntries(subscriptions.map(entry => [entry.topic.key, entry.isSubscribed]))
}

describe.skipIf(skipWithoutPostgres)("listContactSubscriptions", () => {
  test("resolves an opt-in topic as unsubscribed and a default-on one as subscribed without rows", async () => {
    const { fixture, workspaceId, contact } = await createFixture()
    await using _ = fixture

    const subscriptions = await listContactSubscriptions(workspaceId, contact)

    expect(subscriptions).toEqual([
      expect.objectContaining({
        topic: expect.objectContaining({ key: "newsletter" }),
        status: null,
        source: null,
        changedAt: null,
        isSubscribed: false,
      }),
      expect.objectContaining({
        topic: expect.objectContaining({ key: "weekly-report" }),
        status: null,
        isSubscribed: true,
      }),
    ])
  })

  test("resolves every topic as unsubscribed for a contact who complained", async () => {
    const { fixture, workspaceId, optIn, contact } = await createFixture()
    await using _ = fixture
    await setContactSubscriptions({
      workspaceId,
      contactId: contact.id,
      changes: [{ topicId: optIn.id, status: "subscribed" }],
      source: "api",
    })
    await db.update(contacts).set({ status: "complained" }).where(eq(contacts.id, contact.id))

    expect(await getSubscribedKeys(workspaceId, contact.id)).toEqual({
      newsletter: false,
      "weekly-report": false,
    })
  })
})

test.skipIf(skipWithoutPostgres)(
  "Postgres rejects a topic or contact from another workspace",
  async () => {
    const { fixture, contact } = await createFixture()
    await using first = fixture
    const { fixture: other, optIn } = await createFixture()
    await using second = other

    for (const workspaceId of [first.workspace.id, second.workspace.id]) {
      const result = await db
        .insert(subscriptionTable)
        .values({
          workspaceId,
          contactId: contact.id,
          topicId: optIn.id,
          status: "subscribed",
          source: "api",
        })
        .catch((error: unknown) => error)
      expect(result).toMatchObject({ cause: { code: "23503" } })
    }
  },
)

describe.skipIf(skipWithoutPostgres)("setContactSubscriptions", () => {
  for (const status of ["complained", "unsubscribed"] as const) {
    test(`refuses to subscribe a contact who ${status} and writes nothing`, async () => {
      const { fixture, workspaceId, optIn, contact } = await createFixture()
      await using _ = fixture
      await db.update(contacts).set({ status }).where(eq(contacts.id, contact.id))

      const result = await setContactSubscriptions({
        workspaceId,
        contactId: contact.id,
        changes: [{ topicId: optIn.id, status: "subscribed" }],
        source: "api",
      })

      expect(result).toEqual({ status: "blocked", contactStatus: status })
      expect(await db.$count(subscriptionTable, eq(subscriptionTable.contactId, contact.id))).toBe(
        0,
      )
    })
  }

  test("lets a contact who complained be unsubscribed further", async () => {
    const { fixture, workspaceId, defaultOn, contact } = await createFixture()
    await using _ = fixture
    await db.update(contacts).set({ status: "complained" }).where(eq(contacts.id, contact.id))

    const result = await setContactSubscriptions({
      workspaceId,
      contactId: contact.id,
      changes: [{ topicId: defaultOn.id, status: "unsubscribed" }],
      source: "api",
    })

    expect(result).toEqual({ status: "updated" })
  })

  test("answers nothing for a contact of another workspace", async () => {
    const { fixture, optIn, contact } = await createFixture()
    await using _ = fixture
    const other = await createFixture()
    await using _other = other.fixture

    const result = await setContactSubscriptions({
      workspaceId: other.workspaceId,
      contactId: contact.id,
      changes: [{ topicId: optIn.id, status: "subscribed" }],
      source: "api",
    })

    expect(result).toBeUndefined()
    expect(await db.$count(subscriptionTable, eq(subscriptionTable.contactId, contact.id))).toBe(0)
  })

  test("writes each status with its source and lets a row override the default", async () => {
    const { fixture, workspaceId, optIn, defaultOn, contact } = await createFixture()
    await using _ = fixture

    await setContactSubscriptions({
      workspaceId,
      contactId: contact.id,
      changes: [
        { topicId: optIn.id, status: "subscribed" },
        { topicId: defaultOn.id, status: "unsubscribed" },
      ],
      source: "person",
    })

    expect(await getSubscribedKeys(workspaceId, contact.id)).toEqual({
      newsletter: true,
      "weekly-report": false,
    })
    const rows = await db
      .select()
      .from(subscriptionTable)
      .where(eq(subscriptionTable.contactId, contact.id))
    expect(rows.map(row => row.source)).toEqual(["person", "person"])
  })

  test("keeps the source and the time of a row whose status a repeat call does not change", async () => {
    const { fixture, workspaceId, optIn, contact } = await createFixture()
    await using _ = fixture
    const changes = [{ topicId: optIn.id, status: "subscribed" as const }]

    await setContactSubscriptions({ workspaceId, contactId: contact.id, changes, source: "person" })
    const first = await getOnlySubscription(contact.id)
    await setContactSubscriptions({ workspaceId, contactId: contact.id, changes, source: "api" })
    const second = await getOnlySubscription(contact.id)

    expect(second).toEqual(first)
  })

  test("moves the time and the source when the status changes", async () => {
    const { fixture, workspaceId, optIn, contact } = await createFixture()
    await using _ = fixture

    await setContactSubscriptions({
      workspaceId,
      contactId: contact.id,
      changes: [{ topicId: optIn.id, status: "subscribed" }],
      source: "person",
    })
    const first = await getOnlySubscription(contact.id)
    await setContactSubscriptions({
      workspaceId,
      contactId: contact.id,
      changes: [{ topicId: optIn.id, status: "unsubscribed" }],
      source: "api",
    })
    const second = await getOnlySubscription(contact.id)

    expect(second).toMatchObject({ id: first.id, status: "unsubscribed", source: "api" })
    expect(second.changedAt.getTime()).toBeGreaterThanOrEqual(first.changedAt.getTime())
  })
})

describe.skipIf(skipWithoutPostgres)("unsubscribeFromEveryTopic", () => {
  test("unsubscribes every named contact from subscribed and default-on topics", async () => {
    const { fixture, workspaceId, optIn, contact } = await createFixture()
    await using _ = fixture
    await setContactSubscriptions({
      workspaceId,
      contactId: contact.id,
      changes: [{ topicId: optIn.id, status: "subscribed" }],
      source: "api",
    })

    await db.transaction(async transaction => {
      const second = requireRow(
        await transaction
          .insert(contacts)
          .values({ workspaceId, email: "second@example.com" })
          .returning(),
      )
      await unsubscribeFromEveryTopic(transaction, workspaceId, [contact.email, second.email])
      expect(
        await transaction.$count(subscriptionTable, eq(subscriptionTable.contactId, second.id)),
      ).toBe(2)
    })

    const rows = await db
      .select()
      .from(subscriptionTable)
      .where(eq(subscriptionTable.contactId, contact.id))
    expect(rows).toHaveLength(2)
    expect(rows.every(row => row.status === "unsubscribed" && row.source === "complaint")).toBe(
      true,
    )
  })

  test("leaves the workspace's other contacts and other workspaces alone", async () => {
    const { fixture, workspaceId, contact } = await createFixture()
    await using _ = fixture
    const other = await createFixture()
    await using _other = other.fixture
    const neighbour = requireRow(
      await db.insert(contacts).values({ workspaceId, email: "other@example.com" }).returning(),
    )

    await db.transaction(async transaction => {
      await unsubscribeFromEveryTopic(transaction, workspaceId, [contact.email])
    })

    expect(await db.$count(subscriptionTable, eq(subscriptionTable.contactId, neighbour.id))).toBe(
      0,
    )
    expect(
      await db.$count(subscriptionTable, eq(subscriptionTable.contactId, other.contact.id)),
    ).toBe(0)
  })
})

describe.skipIf(skipWithoutPostgres)("topics", () => {
  test("refuses a second topic with the same key in a workspace", async () => {
    const { fixture, workspaceId } = await createFixture()
    await using _ = fixture

    await expectUniqueViolation(
      createTopic({
        workspaceId,
        key: "newsletter",
        name: "Again",
        kind: "marketing",
        defaultSubscribed: false,
      }),
    )
  })

  test("changes only a topic of the workspace", async () => {
    const { fixture, optIn } = await createFixture()
    await using _ = fixture
    const other = await createFixture()
    await using _other = other.fixture

    expect(
      await updateTopic({ workspaceId: other.workspaceId, id: optIn.id, name: "Taken" }),
    ).toBeUndefined()
    expect(await deleteTopic({ workspaceId: other.workspaceId, id: optIn.id })).toBeUndefined()
    expect(
      requireRow(await db.select().from(topics).where(eq(topics.id, optIn.id)).limit(1)),
    ).toMatchObject({
      name: "Newsletter",
    })
  })

  test("keeps every opt-out of a deleted topic and refuses its key to a new topic", async () => {
    const { fixture, workspaceId, defaultOn, contact } = await createFixture()
    await using _ = fixture
    await setContactSubscriptions({
      workspaceId,
      contactId: contact.id,
      changes: [{ topicId: defaultOn.id, status: "unsubscribed" }],
      source: "api",
    })

    await deleteTopic({ workspaceId, id: defaultOn.id })
    await expectUniqueViolation(
      createTopic({
        workspaceId,
        key: "weekly-report",
        name: "Weekly report",
        kind: "notification",
        defaultSubscribed: true,
      }),
    )
    const row = await getOnlySubscription(contact.id)
    expect(row).toMatchObject({ topicId: defaultOn.id, status: "unsubscribed" })
  })

  test("hides a deleted topic from every read, and changes or deletes it only once", async () => {
    const { fixture, workspaceId, optIn, contact } = await createFixture()
    await using _ = fixture

    expect(await deleteTopic({ workspaceId, id: optIn.id })).toMatchObject({ key: "newsletter" })

    expect(await findTopicByKey(workspaceId, "newsletter")).toBeUndefined()
    expect((await listTopics(workspaceId)).map(topic => topic.key)).toEqual(["weekly-report"])
    expect(await getSubscribedKeys(workspaceId, contact.id)).toEqual({ "weekly-report": true })
    expect(await updateTopic({ workspaceId, id: optIn.id, name: "Back" })).toBeUndefined()
    expect(await deleteTopic({ workspaceId, id: optIn.id })).toBeUndefined()
  })
})
