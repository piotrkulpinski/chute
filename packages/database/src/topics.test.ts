import { describe, expect, test } from "bun:test"
import { db } from "./index"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace } from "./test-workspace"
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
    const optIn = await createTopic({
      workspaceId,
      key: "newsletter",
      name: "Newsletter",
      kind: "marketing",
      defaultSubscribed: false,
    })
    const defaultOn = await createTopic({
      workspaceId,
      key: "weekly-report",
      name: "Weekly report",
      kind: "notification",
      defaultSubscribed: true,
    })
    const contact = await db.contact.create({ data: { workspaceId, email: "reader@example.com" } })

    return { fixture, workspaceId, optIn, defaultOn, contact }
  })
}

/** Each topic key with whether the contact counts as subscribed to it. */
async function getSubscribedKeys(workspaceId: string, contactId: string) {
  const contact = await db.contact.findUniqueOrThrow({ where: { id: contactId } })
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
    await db.contact.update({ where: { id: contact.id }, data: { status: "complained" } })

    expect(await getSubscribedKeys(workspaceId, contact.id)).toEqual({
      newsletter: false,
      "weekly-report": false,
    })
  })
})

describe.skipIf(skipWithoutPostgres)("setContactSubscriptions", () => {
  for (const status of ["complained", "unsubscribed"] as const) {
    test(`refuses to subscribe a contact who ${status} and writes nothing`, async () => {
      const { fixture, workspaceId, optIn, contact } = await createFixture()
      await using _ = fixture
      await db.contact.update({ where: { id: contact.id }, data: { status } })

      const result = await setContactSubscriptions({
        workspaceId,
        contactId: contact.id,
        changes: [{ topicId: optIn.id, status: "subscribed" }],
        source: "api",
      })

      expect(result).toEqual({ status: "blocked", contactStatus: status })
      expect(await db.subscription.count({ where: { contactId: contact.id } })).toBe(0)
    })
  }

  test("lets a contact who complained be unsubscribed further", async () => {
    const { fixture, workspaceId, defaultOn, contact } = await createFixture()
    await using _ = fixture
    await db.contact.update({ where: { id: contact.id }, data: { status: "complained" } })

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
    expect(await db.subscription.count({ where: { contactId: contact.id } })).toBe(0)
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
    const rows = await db.subscription.findMany({ where: { contactId: contact.id } })
    expect(rows.map(row => row.source)).toEqual(["person", "person"])
  })

  test("keeps the source and the time of a row whose status a repeat call does not change", async () => {
    const { fixture, workspaceId, optIn, contact } = await createFixture()
    await using _ = fixture
    const changes = [{ topicId: optIn.id, status: "subscribed" as const }]

    await setContactSubscriptions({ workspaceId, contactId: contact.id, changes, source: "person" })
    const first = await db.subscription.findFirstOrThrow({ where: { contactId: contact.id } })
    await setContactSubscriptions({ workspaceId, contactId: contact.id, changes, source: "api" })
    const second = await db.subscription.findFirstOrThrow({ where: { contactId: contact.id } })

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
    const first = await db.subscription.findFirstOrThrow({ where: { contactId: contact.id } })
    await setContactSubscriptions({
      workspaceId,
      contactId: contact.id,
      changes: [{ topicId: optIn.id, status: "unsubscribed" }],
      source: "api",
    })
    const second = await db.subscription.findFirstOrThrow({ where: { contactId: contact.id } })

    expect(second).toMatchObject({ id: first.id, status: "unsubscribed", source: "api" })
    expect(second.changedAt.getTime()).toBeGreaterThanOrEqual(first.changedAt.getTime())
  })
})

describe.skipIf(skipWithoutPostgres)("unsubscribeFromEveryTopic", () => {
  test("writes an unsubscribed row for every topic, a default-on and a subscribed one included", async () => {
    const { fixture, workspaceId, optIn, contact } = await createFixture()
    await using _ = fixture
    await setContactSubscriptions({
      workspaceId,
      contactId: contact.id,
      changes: [{ topicId: optIn.id, status: "subscribed" }],
      source: "api",
    })

    await db.$transaction(async transaction => {
      await unsubscribeFromEveryTopic(transaction, workspaceId, ["reader@example.com"])
    })

    const rows = await db.subscription.findMany({ where: { contactId: contact.id } })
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
    const neighbour = await db.contact.create({ data: { workspaceId, email: "other@example.com" } })

    await db.$transaction(async transaction => {
      await unsubscribeFromEveryTopic(transaction, workspaceId, [contact.email])
    })

    expect(await db.subscription.count({ where: { contactId: neighbour.id } })).toBe(0)
    expect(await db.subscription.count({ where: { contactId: other.contact.id } })).toBe(0)
  })
})

describe.skipIf(skipWithoutPostgres)("topics", () => {
  test("refuses a second topic with the same key in a workspace", async () => {
    const { fixture, workspaceId } = await createFixture()
    await using _ = fixture

    const rejection = await createTopic({
      workspaceId,
      key: "newsletter",
      name: "Again",
      kind: "marketing",
      defaultSubscribed: false,
    }).catch((error: unknown) => error)

    expect(rejection).toMatchObject({ code: "P2002" })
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
    expect(await db.topic.findUniqueOrThrow({ where: { id: optIn.id } })).toMatchObject({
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
    const recreated = await createTopic({
      workspaceId,
      key: "weekly-report",
      name: "Weekly report",
      kind: "notification",
      defaultSubscribed: true,
    }).catch((error: unknown) => error)

    expect(recreated).toMatchObject({ code: "P2002" })
    const row = await db.subscription.findFirstOrThrow({ where: { contactId: contact.id } })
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
