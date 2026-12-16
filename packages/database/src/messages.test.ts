import { describe, expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { db, requireRow } from "./index"
import {
  createTransactionalMessage,
  findMessage,
  findMessageWithEvents,
  listMessages,
  recordMessageError,
  startMessageAttempt,
} from "./messages"
import { contacts, messages, subscriptions, suppressions, topics } from "./schema"
import { createTestBlock, createTestDomain } from "./test-address-checks"
import { createTestMessage } from "./test-messages"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace } from "./test-workspace"

const EMAIL = {
  to: "Reader@Example.com",
  from: "Chute <hello@example.com>",
  subject: "Reset your password",
  html: "<p>Reset</p>",
}

async function enqueueNothing() {}

describe.skipIf(skipWithoutPostgres)("createTransactionalMessage", () => {
  test("stores a queued message under the normalized address and queues it once", async () => {
    await using fixture = await createTestWorkspace()
    const queued: string[] = []

    const { message, isDuplicate } = await createTransactionalMessage({
      ...EMAIL,
      workspaceId: fixture.workspace.id,
      enqueue: async (_transaction, id) => queued.push(id),
    })

    expect(isDuplicate).toBe(false)
    expect(message).toMatchObject({
      to: "reader@example.com",
      stream: "transactional",
      status: "queued",
      attempts: 0,
    })
    expect(queued).toEqual([message.id])
  })

  test("returns the stored message for a repeated dedupe key and queues nothing", async () => {
    await using fixture = await createTestWorkspace()
    const options = { ...EMAIL, workspaceId: fixture.workspace.id, dedupeKey: "reset-1" }
    let queuedCount = 0
    async function enqueue() {
      queuedCount++
    }

    const first = await createTransactionalMessage({ ...options, enqueue })
    const second = await createTransactionalMessage({ ...options, subject: "Other", enqueue })

    expect(second).toEqual({ message: first.message, isDuplicate: true })
    expect(queuedCount).toBe(1)
  })

  test("stores one message when two requests with one dedupe key race", async () => {
    await using fixture = await createTestWorkspace()
    const options = {
      ...EMAIL,
      workspaceId: fixture.workspace.id,
      dedupeKey: "race",
      enqueue: enqueueNothing,
    }

    const results = await Promise.all([
      createTransactionalMessage(options),
      createTransactionalMessage(options),
    ])

    expect(results[0].message.id).toBe(results[1].message.id)
    expect(results.filter(result => result.isDuplicate)).toHaveLength(1)
    expect(await db.$count(messages, eq(messages.workspaceId, fixture.workspace.id))).toBe(1)
  })

  test("keeps dedupe keys apart per workspace", async () => {
    await using first = await createTestWorkspace()
    await using second = await createTestWorkspace()
    const options = { ...EMAIL, dedupeKey: "shared", enqueue: enqueueNothing }

    const a = await createTransactionalMessage({ ...options, workspaceId: first.workspace.id })
    const b = await createTransactionalMessage({ ...options, workspaceId: second.workspace.id })

    expect(a.message.id).not.toBe(b.message.id)
    expect(b.isDuplicate).toBe(false)
  })

  test("stores a suppressed address as skipped and never queues it", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    await db
      .insert(suppressions)
      .values({ workspaceId, email: "reader@example.com", reason: "bounce" })
    let queuedCount = 0

    const { message } = await createTransactionalMessage({
      ...EMAIL,
      workspaceId,
      enqueue: async () => queuedCount++,
    })

    expect(message.status).toBe("skipped")
    expect(message.skipReason).toBe("suppressed")
    expect(message.statusReason).toContain("bounce")
    expect(queuedCount).toBe(0)
  })

  test("stores nothing when queueing fails", async () => {
    await using fixture = await createTestWorkspace()

    const rejection = await createTransactionalMessage({
      ...EMAIL,
      workspaceId: fixture.workspace.id,
      enqueue: () => Promise.reject(new Error("Queue down")),
    }).catch((error: unknown) => error)

    expect(rejection).toBeInstanceOf(Error)
    expect(await db.$count(messages, eq(messages.workspaceId, fixture.workspace.id))).toBe(0)
  })

  test("links the message to the workspace's contact for the address", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const contact = requireRow(
      await db.insert(contacts).values({ workspaceId, email: "reader@example.com" }).returning(),
    )

    const { message } = await createTransactionalMessage({
      ...EMAIL,
      workspaceId,
      enqueue: enqueueNothing,
    })

    const [stored] = await db.select().from(messages).where(eq(messages.id, message.id)).limit(1)
    expect(stored?.contactId).toBe(contact.id)
  })
})

/** A topic of the workspace, opt-in unless `defaultSubscribed` says otherwise. */
async function createTopic(workspaceId: string, defaultSubscribed = false) {
  return requireRow(
    await db
      .insert(topics)
      .values({
        workspaceId,
        key: "weekly-report",
        name: "Weekly report",
        kind: "notification",
        defaultSubscribed,
      })
      .returning(),
  )
}

/** Sends to the reader with the topic and answers the message and how many sends were queued. */
async function sendWithTopic(workspaceId: string, topic: Awaited<ReturnType<typeof createTopic>>) {
  let queuedCount = 0
  const { message } = await createTransactionalMessage({
    ...EMAIL,
    workspaceId,
    topic,
    enqueue: async () => queuedCount++,
  })

  return { message, queuedCount }
}

describe.skipIf(skipWithoutPostgres)("createTransactionalMessage with a topic", () => {
  test("skips a contact who unsubscribed from a default-on topic", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const topic = await createTopic(workspaceId, true)
    const contact = requireRow(
      await db.insert(contacts).values({ workspaceId, email: "reader@example.com" }).returning(),
    )
    await db.insert(subscriptions).values({
      workspaceId,
      contactId: contact.id,
      topicId: topic.id,
      status: "unsubscribed",
      source: "api",
    })

    const { message, queuedCount } = await sendWithTopic(workspaceId, topic)

    expect(message).toMatchObject({
      status: "skipped",
      skipReason: "unsubscribed",
      statusReason: 'The contact is not subscribed to the topic "weekly-report".',
    })
    expect(queuedCount).toBe(0)
    const stored = requireRow(
      await db.select().from(messages).where(eq(messages.id, message.id)).limit(1),
    )
    expect(stored.topicId).toBe(topic.id)
  })

  test("skips an opt-in topic for a contact without a row", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const topic = await createTopic(workspaceId)
    await db.insert(contacts).values({ workspaceId, email: "reader@example.com" })

    const { message, queuedCount } = await sendWithTopic(workspaceId, topic)

    expect(message).toMatchObject({ status: "skipped", skipReason: "unsubscribed" })
    expect(queuedCount).toBe(0)
  })

  test("skips an opt-in topic for an address without a contact, and creates none", async () => {
    await using fixture = await createTestWorkspace()
    const topic = await createTopic(fixture.workspace.id)

    const { message, queuedCount } = await sendWithTopic(fixture.workspace.id, topic)

    expect(message).toMatchObject({ status: "skipped", skipReason: "unsubscribed" })
    expect(queuedCount).toBe(0)
    expect(await db.$count(contacts, eq(contacts.workspaceId, fixture.workspace.id))).toBe(0)
  })

  test("creates a contact for a default-on topic send to an address without one", async () => {
    await using fixture = await createTestWorkspace()
    const topic = await createTopic(fixture.workspace.id, true)

    const { message, queuedCount } = await sendWithTopic(fixture.workspace.id, topic)

    const contact = requireRow(
      await db
        .select()
        .from(contacts)
        .where(eq(contacts.workspaceId, fixture.workspace.id))
        .limit(1),
    )
    expect(contact).toMatchObject({ email: "reader@example.com", status: "active", source: "send" })
    expect(queuedCount).toBe(1)
    const stored = requireRow(
      await db.select().from(messages).where(eq(messages.id, message.id)).limit(1),
    )
    expect(stored.contactId).toBe(contact.id)
  })

  test("skips a contact who complained, even with a subscribed row", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const topic = await createTopic(workspaceId)
    const contact = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId, email: "reader@example.com", status: "complained" })
        .returning(),
    )
    await db.insert(subscriptions).values({
      workspaceId,
      contactId: contact.id,
      topicId: topic.id,
      status: "subscribed",
      source: "api",
    })

    const { message } = await sendWithTopic(workspaceId, topic)

    expect(message).toMatchObject({ status: "skipped", skipReason: "unsubscribed" })
  })

  test("names the suppression when the address is both suppressed and unsubscribed", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const topic = await createTopic(workspaceId)
    await db
      .insert(suppressions)
      .values({ workspaceId, email: "reader@example.com", reason: "complaint" })

    const { message } = await sendWithTopic(workspaceId, topic)

    expect(message).toMatchObject({ status: "skipped", skipReason: "suppressed" })
  })

  test("sends a default-on topic to a contact without a row", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const topic = await createTopic(workspaceId, true)
    await db.insert(contacts).values({ workspaceId, email: "reader@example.com" })

    const { message, queuedCount } = await sendWithTopic(workspaceId, topic)

    expect(message).toMatchObject({ status: "queued", skipReason: null })
    expect(queuedCount).toBe(1)
  })

  test("sends a default-on topic to an address without a contact", async () => {
    await using fixture = await createTestWorkspace()
    const topic = await createTopic(fixture.workspace.id, true)

    const { message, queuedCount } = await sendWithTopic(fixture.workspace.id, topic)

    expect(message.status).toBe("queued")
    expect(queuedCount).toBe(1)
  })

  test("sends an opt-in topic to a subscribed contact", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const topic = await createTopic(workspaceId)
    const contact = requireRow(
      await db.insert(contacts).values({ workspaceId, email: "reader@example.com" }).returning(),
    )
    await db.insert(subscriptions).values({
      workspaceId,
      contactId: contact.id,
      topicId: topic.id,
      status: "subscribed",
      source: "api",
    })

    const { message, queuedCount } = await sendWithTopic(workspaceId, topic)

    expect(message.status).toBe("queued")
    expect(queuedCount).toBe(1)
  })
})

describe.skipIf(skipWithoutPostgres)("findMessage", () => {
  test("finds a message only in its own workspace", async () => {
    await using own = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { message } = await createTransactionalMessage({
      ...EMAIL,
      workspaceId: own.workspace.id,
      enqueue: enqueueNothing,
    })

    expect(await findMessage({ workspaceId: own.workspace.id, id: message.id })).toEqual(message)
    expect(await findMessage({ workspaceId: other.workspace.id, id: message.id })).toBeUndefined()
  })
})

describe.skipIf(skipWithoutPostgres)("startMessageAttempt", () => {
  test("counts an attempt on a queued message and refuses one that left the queue", async () => {
    await using fixture = await createTestWorkspace()
    const { message } = await createTransactionalMessage({
      ...EMAIL,
      workspaceId: fixture.workspace.id,
      enqueue: enqueueNothing,
    })

    expect((await startMessageAttempt(message.id))?.attempts).toBe(1)

    await db.update(messages).set({ status: "sent" }).where(eq(messages.id, message.id))
    expect(await startMessageAttempt(message.id)).toBeUndefined()
  })

  test("skips a queued message whose address was suppressed since it was stored", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const { message } = await createTransactionalMessage({
      ...EMAIL,
      workspaceId,
      enqueue: enqueueNothing,
    })
    await db
      .insert(suppressions)
      .values({ workspaceId, email: "reader@example.com", reason: "complaint" })

    expect(await startMessageAttempt(message.id)).toBeUndefined()

    const stored = requireRow(
      await db.select().from(messages).where(eq(messages.id, message.id)).limit(1),
    )
    expect(stored).toMatchObject({ status: "skipped", skipReason: "suppressed", attempts: 0 })
  })

  test("fails a queued message whose address was blocked since it was stored", async () => {
    await using fixture = await createTestWorkspace()
    const domain = createTestDomain()
    const { message } = await createTransactionalMessage({
      ...EMAIL,
      to: `reader@${domain}`,
      workspaceId: fixture.workspace.id,
      enqueue: enqueueNothing,
    })
    await using _ = await createTestBlock("domain", domain)

    expect(await startMessageAttempt(message.id)).toBeUndefined()

    const stored = requireRow(
      await db.select().from(messages).where(eq(messages.id, message.id)).limit(1),
    )
    expect(stored).toMatchObject({ status: "failed", rejectReason: "blocked", attempts: 0 })
  })

  test("skips a queued message to an address another workspace's mail bounced from", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const to = `reader@${createTestDomain()}`
    const { message } = await createTransactionalMessage({
      ...EMAIL,
      to,
      workspaceId: fixture.workspace.id,
      enqueue: enqueueNothing,
    })
    await db.insert(suppressions).values({
      workspaceId: null,
      sourceWorkspaceId: other.workspace.id,
      email: to,
      reason: "bounce",
    })

    expect(await startMessageAttempt(message.id)).toBeUndefined()

    const stored = requireRow(
      await db.select().from(messages).where(eq(messages.id, message.id)).limit(1),
    )
    expect(stored).toMatchObject({ status: "skipped", skipReason: "suppressed" })
  })

  test("skips a queued topic message whose contact unsubscribed since it was stored", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const topic = await createTopic(workspaceId, true)
    const contact = requireRow(
      await db.insert(contacts).values({ workspaceId, email: "reader@example.com" }).returning(),
    )
    const { message } = await sendWithTopic(workspaceId, topic)
    await db.insert(subscriptions).values({
      workspaceId,
      contactId: contact.id,
      topicId: topic.id,
      status: "unsubscribed",
      source: "api",
    })

    expect(await startMessageAttempt(message.id)).toBeUndefined()

    const stored = requireRow(
      await db.select().from(messages).where(eq(messages.id, message.id)).limit(1),
    )
    expect(stored).toMatchObject({ status: "skipped", skipReason: "unsubscribed", attempts: 0 })
  })
})

describe.skipIf(skipWithoutPostgres)("recordMessageError", () => {
  test("records the error on a queued message", async () => {
    await using fixture = await createTestWorkspace()
    const { message } = await createTransactionalMessage({
      ...EMAIL,
      workspaceId: fixture.workspace.id,
      enqueue: enqueueNothing,
    })

    await recordMessageError(message.id, "Timed out")

    expect(
      (await findMessage({ workspaceId: fixture.workspace.id, id: message.id }))?.statusReason,
    ).toBe("Timed out")
  })

  test("leaves the reason of a message an SES event already moved on", async () => {
    await using fixture = await createTestWorkspace()
    const { message } = await createTransactionalMessage({
      ...EMAIL,
      workspaceId: fixture.workspace.id,
      enqueue: enqueueNothing,
    })
    await db.update(messages).set({ status: "delivered" }).where(eq(messages.id, message.id))

    await recordMessageError(message.id, "Timed out")

    expect(
      requireRow(await db.select().from(messages).where(eq(messages.id, message.id)).limit(1)),
    ).toMatchObject({
      status: "delivered",
      statusReason: null,
    })
  })
})

describe.skipIf(skipWithoutPostgres)("listMessages", () => {
  const PAGE = { page: 1, perPage: 50 }

  test("lists the workspace's messages newest first, with the total", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const id = fixture.workspace.id

    const older = await createTestMessage(id, { createdAt: new Date("2026-11-01T10:00:00Z") })
    const newer = await createTestMessage(id, { createdAt: new Date("2026-11-02T10:00:00Z") })
    await createTestMessage(other.workspace.id)

    const { data, total } = await listMessages({ workspaceId: id, ...PAGE })
    expect(data.map(message => message.id)).toEqual([newer.id, older.id])
    expect(total).toBe(2)
    expect(data[0]).not.toHaveProperty("html")
  })

  test("filters by stream, status and creation time", async () => {
    await using fixture = await createTestWorkspace()
    const id = fixture.workspace.id

    const bounced = await createTestMessage(id, { status: "bounced" })
    const failed = await createTestMessage(id, { status: "failed" })
    const marketing = await createTestMessage(id, { stream: "marketing" })
    const old = await createTestMessage(id, { createdAt: new Date("2026-01-01T00:00:00Z") })

    async function listIds(filters: Parameters<typeof listMessages>[0]) {
      const { data } = await listMessages(filters)
      return data.map(message => message.id).toSorted()
    }

    expect(await listIds({ workspaceId: id, ...PAGE, stream: "marketing" })).toEqual([marketing.id])
    expect(await listIds({ workspaceId: id, ...PAGE, statuses: ["bounced", "failed"] })).toEqual(
      [bounced.id, failed.id].toSorted(),
    )
    expect(
      await listIds({ workspaceId: id, ...PAGE, since: new Date("2026-06-01T00:00:00Z") }),
    ).not.toContain(old.id)
  })

  test("searches by part of the recipient or by an exact id", async () => {
    await using fixture = await createTestWorkspace()
    const id = fixture.workspace.id

    const jane = await createTestMessage(id, { to: "jane@example.com" })
    await createTestMessage(id, { to: "joe@example.org" })

    for (const query of ["JANE@", "example.com", jane.id]) {
      const { data } = await listMessages({ workspaceId: id, ...PAGE, query })
      expect(data.map(message => message.id)).toEqual([jane.id])
    }
  })

  test("reads `%`, `_` and a backslash in the search as themselves", async () => {
    await using fixture = await createTestWorkspace()
    const id = fixture.workspace.id

    const underscore = await createTestMessage(id, { to: "a_b@example.com" })
    await createTestMessage(id, { to: "axb@example.com" })

    for (const [query, expected] of [
      ["a_b", [underscore.id]],
      ["%", []],
      ["\\", []],
    ] as const) {
      const { data } = await listMessages({ workspaceId: id, ...PAGE, query })
      expect(data.map(message => message.id)).toEqual([...expected])
    }
  })

  test("pages through the matches", async () => {
    await using fixture = await createTestWorkspace()
    const id = fixture.workspace.id

    for (const day of [1, 2, 3]) {
      await createTestMessage(id, { createdAt: new Date(`2026-11-0${day}T00:00:00Z`) })
    }

    const second = await listMessages({ workspaceId: id, page: 2, perPage: 2 })
    expect(second.data).toHaveLength(1)
    expect(second.data[0]?.createdAt).toEqual(new Date("2026-11-01T00:00:00Z"))
    expect(second.total).toBe(3)
  })
})

describe.skipIf(skipWithoutPostgres)("findMessageWithEvents", () => {
  test("answers the bodies and the events, oldest first, within the workspace", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()

    const message = await createTestMessage(fixture.workspace.id, {
      status: "bounced",
      events: [
        { type: "bounce", bounceType: "permanent", occurredAt: new Date("2026-11-02T10:05:00Z") },
        { type: "delivery", occurredAt: new Date("2026-11-02T10:01:00.123Z") },
      ],
    })

    const found = await findMessageWithEvents({ workspaceId: fixture.workspace.id, id: message.id })
    expect(found?.html).toBe("<p>Hello</p>")
    expect(found?.events[0]?.occurredAt).toEqual(new Date("2026-11-02T10:01:00.123Z"))
    expect(found?.events[0]).not.toHaveProperty("payload")
    expect(found?.events.map(event => [event.type, event.bounceType])).toEqual([
      ["delivery", null],
      ["bounce", "permanent"],
    ])

    expect(
      await findMessageWithEvents({ workspaceId: other.workspace.id, id: message.id }),
    ).toBeUndefined()
  })
})
