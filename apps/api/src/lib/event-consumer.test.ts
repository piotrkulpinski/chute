import { describe, expect, spyOn, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import type { Stream } from "@chute/database/enums"
import { createTransactionalMessage, markMessageSent } from "@chute/database/messages"
import {
  contacts,
  domains,
  events as eventTable,
  messages as messageTable,
  subscriptions,
  suppressions as suppressionTable,
  topics,
} from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { and, eq } from "drizzle-orm"
import { ingestQueueMessage, pollEventQueue, startEventConsumer } from "./event-consumer"
import {
  buildBounceEvent,
  buildComplaintEvent,
  buildDeliveryEvent,
  buildSendEvent,
  createFakeEventQueue,
  wrapInSnsEnvelope,
} from "./test-ses-events"

const RECIPIENT = "reader@example.com"

/** A sent message to the recipient, with an active contact, and the SES id it went out under. */
async function createSentMessage(workspaceId: string, { isSesIdStored = true } = {}) {
  const contact = requireRow(
    await db.insert(contacts).values({ workspaceId, email: RECIPIENT }).returning(),
  )
  const { message } = await createTransactionalMessage({
    workspaceId,
    to: RECIPIENT,
    from: "Chute <hello@example.com>",
    subject: "Reset your password",
    text: "Reset",
    enqueue: async () => {},
  })

  const sesMessageId = `ses-${crypto.randomUUID()}`
  if (isSesIdStored) await markMessageSent(message.id, sesMessageId)

  return { message, contact, sesMessageId, mail: { sesMessageId, messageId: message.id } }
}

/**
 * Lists a sender domain on the workspace and answers an address on it. Each test gets its own
 * domain, since every worktree shares the local database.
 */
async function addSenderDomain(workspaceId: string, from = `app@${crypto.randomUUID()}.test`) {
  const name = from.split("@")[1] ?? ""
  await db.insert(domains).values({ workspaceId, name, stream: "transactional" })

  return from
}

/**
 * An opt-in topic the recipient's contact subscribed to and a default-on topic without a row, the
 * two ways a contact counts as subscribed.
 */
async function createSubscribedTopics(workspaceId: string) {
  const contact = requireRow(
    await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.email, RECIPIENT)))
      .limit(1),
  )
  const optIn = requireRow(
    await db
      .insert(topics)
      .values({ workspaceId, key: "newsletter", name: "Newsletter", kind: "marketing" })
      .returning(),
  )
  await db.insert(topics).values({
    workspaceId,
    key: "weekly-report",
    name: "Weekly report",
    kind: "notification",
    defaultSubscribed: true,
  })
  await db.insert(subscriptions).values({
    workspaceId,
    contactId: contact.id,
    topicId: optIn.id,
    status: "subscribed",
    source: "api",
  })

  return contact
}

/** The recipient's contact's subscription rows, each topic key with its status and source. */
async function getSubscriptions(contactId: string) {
  return await db
    .select({
      status: subscriptions.status,
      source: subscriptions.source,
      topic: topics.key,
    })
    .from(subscriptions)
    .innerJoin(topics, eq(subscriptions.topicId, topics.id))
    .where(eq(subscriptions.contactId, contactId))
    .orderBy(topics.key)
}

const UNSUBSCRIBED_BY_COMPLAINT: Awaited<ReturnType<typeof getSubscriptions>> = [
  { topic: "newsletter", status: "unsubscribed", source: "complaint" },
  { topic: "weekly-report", status: "unsubscribed", source: "complaint" },
]

/** Hands one event to the consumer as SNS delivers it to a stream's queue. */
async function ingest(event: unknown, stream: Stream = "transactional") {
  return await ingestQueueMessage(JSON.stringify(wrapInSnsEnvelope(event)), stream)
}

async function getState(workspaceId: string, messageId: string) {
  const [message, contact, events, suppressions] = await Promise.all([
    db.select().from(messageTable).where(eq(messageTable.id, messageId)).limit(1).then(requireRow),
    db
      .select()
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.email, RECIPIENT)))
      .limit(1)
      .then(requireRow),
    db.select().from(eventTable).where(eq(eventTable.messageId, messageId)),
    db.select().from(suppressionTable).where(eq(suppressionTable.sourceWorkspaceId, workspaceId)),
  ])

  return { message, contact, events, suppressions }
}

describe.skipIf(skipWithoutPostgres)("ingestQueueMessage", () => {
  test("records a delivery and marks the message delivered", async () => {
    await using fixture = await createTestWorkspace()
    const { message, contact, mail } = await createSentMessage(fixture.workspace.id)

    expect(await ingest(buildDeliveryEvent(mail))).toBe("recorded")

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.message).toMatchObject({ status: "delivered", statusReason: null })
    expect(state.events).toEqual([
      expect.objectContaining({
        type: "delivery",
        stream: "transactional",
        bounceType: null,
        contactId: contact.id,
        occurredAt: new Date("2026-12-03T10:00:02.000Z"),
      }),
    ])
    expect(state.contact.status).toBe("active")
    expect(state.suppressions).toEqual([])
  })

  test("suppresses the address and marks the contact bounced on a hard bounce", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)

    expect(await ingest(buildBounceEvent(mail, "Permanent"))).toBe("recorded")

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.message).toMatchObject({
      status: "bounced",
      statusReason: "SES reported a permanent bounce (General): smtp; 550 5.1.1 user unknown",
    })
    expect(state.events).toEqual([
      expect.objectContaining({ type: "bounce", bounceType: "permanent", subType: "General" }),
    ])
    expect(state.contact.status).toBe("bounced")
    expect(state.suppressions).toEqual([
      expect.objectContaining({ email: RECIPIENT, reason: "bounce", eventId: state.events[0]?.id }),
    ])
  })

  test("only logs a soft bounce", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)

    expect(await ingest(buildBounceEvent(mail, "Transient"))).toBe("recorded")

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.message.status).toBe("sent")
    expect(state.events).toEqual([
      expect.objectContaining({ type: "bounce", bounceType: "transient", subType: "MailboxFull" }),
    ])
    expect(state.contact.status).toBe("active")
    expect(state.suppressions).toEqual([])
  })

  test("suppresses the address and marks the contact complained on a complaint", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)

    await ingest(buildDeliveryEvent(mail))
    expect(await ingest(buildComplaintEvent(mail))).toBe("recorded")

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.message).toMatchObject({
      status: "complained",
      statusReason: "The recipient reported the email as spam (abuse).",
    })
    expect(state.events.map(event => event.type).toSorted()).toEqual(["complaint", "delivery"])
    expect(state.contact.status).toBe("complained")
    expect(state.suppressions).toEqual([
      expect.objectContaining({ email: RECIPIENT, reason: "complaint" }),
    ])
  })

  test("unsubscribes the contact from every topic on a complaint about Chute's email", async () => {
    await using fixture = await createTestWorkspace()
    const { mail } = await createSentMessage(fixture.workspace.id)
    const contact = await createSubscribedTopics(fixture.workspace.id)

    expect(await ingest(buildComplaintEvent(mail))).toBe("recorded")

    expect(await getSubscriptions(contact.id)).toEqual(UNSUBSCRIBED_BY_COMPLAINT)
  })

  test("unsubscribes the contact from every topic on a complaint about another app's email", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const from = await addSenderDomain(workspaceId)
    await db.insert(contacts).values({ workspaceId, email: RECIPIENT })
    const contact = await createSubscribedTopics(workspaceId)
    const mail = { sesMessageId: `ses-${crypto.randomUUID()}`, from }

    expect(await ingest(buildComplaintEvent(mail))).toBe("recorded")

    expect(await getSubscriptions(contact.id)).toEqual(UNSUBSCRIBED_BY_COMPLAINT)
    const stored = requireRow(
      await db.select().from(contacts).where(eq(contacts.id, contact.id)).limit(1),
    )
    expect(stored.status).toBe("complained")
    expect(
      await db
        .select()
        .from(suppressionTable)
        .where(eq(suppressionTable.sourceWorkspaceId, workspaceId)),
    ).toEqual([expect.objectContaining({ email: RECIPIENT, reason: "complaint" })])
  })

  test("marks the contact bounced and keeps its subscriptions on a hard bounce of another app's email", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const from = await addSenderDomain(workspaceId)
    await db.insert(contacts).values({ workspaceId, email: RECIPIENT })
    const contact = await createSubscribedTopics(workspaceId)
    const mail = { sesMessageId: `ses-${crypto.randomUUID()}`, from }

    expect(await ingest(buildBounceEvent(mail, "Permanent"))).toBe("recorded")

    const stored = requireRow(
      await db.select().from(contacts).where(eq(contacts.id, contact.id)).limit(1),
    )
    expect(stored.status).toBe("bounced")
    expect(
      await db
        .select()
        .from(suppressionTable)
        .where(eq(suppressionTable.sourceWorkspaceId, workspaceId)),
    ).toEqual([expect.objectContaining({ email: RECIPIENT, reason: "bounce" })])
    expect(await getSubscriptions(contact.id)).toEqual([
      { topic: "newsletter", status: "subscribed", source: "api" },
    ])
  })

  test("keeps a contact who unsubscribed from everything unsubscribed after a hard bounce", async () => {
    await using fixture = await createTestWorkspace()
    const { message, contact, mail } = await createSentMessage(fixture.workspace.id)
    await db.update(contacts).set({ status: "unsubscribed" }).where(eq(contacts.id, contact.id))

    expect(await ingest(buildBounceEvent(mail, "Permanent"))).toBe("recorded")

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.contact.status).toBe("unsubscribed")
    expect(state.suppressions).toEqual([expect.objectContaining({ reason: "bounce" })])
  })

  test("leaves subscriptions alone on a soft bounce", async () => {
    await using fixture = await createTestWorkspace()
    const { mail } = await createSentMessage(fixture.workspace.id)
    const contact = await createSubscribedTopics(fixture.workspace.id)

    await ingest(buildBounceEvent(mail, "Transient"))

    expect(await getSubscriptions(contact.id)).toEqual([
      { topic: "newsletter", status: "subscribed", source: "api" },
    ])
  })

  test("stores another app's send under the workspace that lists its domain", async () => {
    await using fixture = await createTestWorkspace()
    const from = await addSenderDomain(fixture.workspace.id)
    const mail = { sesMessageId: `ses-${crypto.randomUUID()}`, from }

    expect(await ingest(buildSendEvent(mail))).toBe("recorded")
    expect(await ingest(buildSendEvent(mail))).toBe("duplicate")

    const messages = await db
      .select()
      .from(messageTable)
      .where(eq(messageTable.workspaceId, fixture.workspace.id))
    expect(messages).toEqual([
      expect.objectContaining({
        stream: "transactional",
        to: RECIPIENT,
        from: `Chute <${from}>`,
        subject: "Reset your password",
        templateKey: "password-reset",
        status: "sent",
        sesMessageId: mail.sesMessageId,
        sentAt: new Date("2026-12-03T10:00:00.000Z"),
        createdAt: new Date("2026-12-03T10:00:00.000Z"),
      }),
    ])
  })

  test("keeps another app's encoded recipient name as sent and links the contact by its address", async () => {
    await using fixture = await createTestWorkspace()
    const from = await addSenderDomain(fixture.workspace.id)
    const contact = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId: fixture.workspace.id, email: RECIPIENT })
        .returning(),
    )
    const mail = {
      sesMessageId: `ses-${crypto.randomUUID()}`,
      from,
      to: "=?UTF-8?B?6JKL5bCP5piO?= <Reader@Example.com>",
    }

    expect(await ingest(buildSendEvent(mail))).toBe("recorded")
    expect(await ingest(buildDeliveryEvent(mail))).toBe("recorded")

    const message = requireRow(
      await db
        .select()
        .from(messageTable)
        .where(eq(messageTable.sesMessageId, mail.sesMessageId))
        .limit(1),
    )
    expect(message).toMatchObject({
      to: RECIPIENT,
      toName: "=?UTF-8?B?6JKL5bCP5piO?=",
      status: "delivered",
    })
    const events = await db.select().from(eventTable).where(eq(eventTable.messageId, message.id))
    expect(events).toEqual([expect.objectContaining({ type: "delivery", contactId: contact.id })])
  })

  test("records an event for another app's email that arrives before its send", async () => {
    await using fixture = await createTestWorkspace()
    const from = await addSenderDomain(fixture.workspace.id)
    const mail = { sesMessageId: `ses-${crypto.randomUUID()}`, from }

    expect(await ingest(buildBounceEvent(mail, "Permanent"))).toBe("recorded")
    expect(await ingest(buildSendEvent(mail))).toBe("duplicate")

    const message = requireRow(
      await db
        .select()
        .from(messageTable)
        .where(eq(messageTable.sesMessageId, mail.sesMessageId))
        .limit(1),
    )
    expect(message).toMatchObject({ workspaceId: fixture.workspace.id, status: "bounced" })
    expect(await db.select().from(eventTable).where(eq(eventTable.messageId, message.id))).toEqual([
      expect.objectContaining({ type: "bounce" }),
    ])
  })

  test("leaves a send event for Chute's own message to the worker", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)

    expect(await ingest(buildSendEvent(mail))).toBe("duplicate")
    expect((await getState(fixture.workspace.id, message.id)).message.status).toBe("sent")
  })

  test("skips another app's email when two workspaces list its domain", async () => {
    await using first = await createTestWorkspace()
    await using second = await createTestWorkspace()
    const from = await addSenderDomain(first.workspace.id)
    await addSenderDomain(second.workspace.id, from)
    const mail = { sesMessageId: `ses-${crypto.randomUUID()}`, from }

    expect(await ingest(buildSendEvent(mail))).toBe("unknown-message")
    expect(await ingest(buildDeliveryEvent(mail))).toBe("unknown-message")
  })

  test("stores another app's email under the stream of the queue that reported it", async () => {
    await using fixture = await createTestWorkspace()
    const from = await addSenderDomain(fixture.workspace.id)
    const mail = { sesMessageId: `ses-${crypto.randomUUID()}`, from }

    expect(await ingest(buildDeliveryEvent(mail), "marketing")).toBe("recorded")

    const message = requireRow(
      await db
        .select()
        .from(messageTable)
        .where(eq(messageTable.sesMessageId, mail.sesMessageId))
        .limit(1),
    )
    expect(message.stream).toBe("marketing")
    expect(await db.select().from(eventTable).where(eq(eventTable.messageId, message.id))).toEqual([
      expect.objectContaining({ stream: "marketing" }),
    ])
  })

  test("attributes another app's email to a workspace that lists its domain on both streams", async () => {
    await using fixture = await createTestWorkspace()
    const from = await addSenderDomain(fixture.workspace.id)
    await db.insert(domains).values({
      workspaceId: fixture.workspace.id,
      name: from.split("@")[1] ?? "",
      stream: "marketing",
    })
    const mail = { sesMessageId: `ses-${crypto.randomUUID()}`, from }

    expect(await ingest(buildSendEvent(mail))).toBe("recorded")
  })

  test("skips another app's email when a second workspace lists a domain the first lists twice", async () => {
    await using first = await createTestWorkspace()
    await using second = await createTestWorkspace()
    const from = await addSenderDomain(first.workspace.id)
    const name = from.split("@")[1] ?? ""
    await db.insert(domains).values({ workspaceId: first.workspace.id, name, stream: "marketing" })
    await addSenderDomain(second.workspace.id, from)
    const mail = { sesMessageId: `ses-${crypto.randomUUID()}`, from }

    expect(await ingest(buildSendEvent(mail))).toBe("unknown-message")
  })

  test("records the stream of the queue an event arrived on", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)
    await db
      .update(messageTable)
      .set({ stream: "marketing" })
      .where(eq(messageTable.id, message.id))

    expect(await ingest(buildDeliveryEvent(mail), "marketing")).toBe("recorded")

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.events).toEqual([expect.objectContaining({ stream: "marketing" })])
  })

  test("skips an event for an email no workspace's domain matches", async () => {
    await using fixture = await createTestWorkspace()
    const { message } = await createSentMessage(fixture.workspace.id)
    const unknown = { sesMessageId: `ses-${crypto.randomUUID()}` }

    expect(await ingest(buildBounceEvent(unknown, "Permanent"))).toBe("unknown-message")

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.events).toEqual([])
    expect(state.suppressions).toEqual([])
    expect(state.contact.status).toBe("active")
  })

  test("stores and applies an event delivered twice once", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)
    const event = buildBounceEvent(mail, "Permanent")

    expect(await ingest(event)).toBe("recorded")
    // The second copy arrives without the SNS envelope, as raw message delivery sends it.
    expect(await ingestQueueMessage(JSON.stringify(event), "transactional")).toBe("duplicate")

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.events).toHaveLength(1)
    expect(state.suppressions).toHaveLength(1)
  })

  test("keeps a bounced message bounced when a delivery event arrives after the bounce", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)

    await ingest(buildBounceEvent(mail, "Permanent"))
    expect(await ingest(buildDeliveryEvent(mail))).toBe("recorded")

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.message.status).toBe("bounced")
    expect(state.events).toHaveLength(2)
  })

  test("keeps a complained contact complained after a later hard bounce", async () => {
    await using fixture = await createTestWorkspace()
    const first = await createSentMessage(fixture.workspace.id)
    await ingest(buildComplaintEvent(first.mail))

    const { message } = await createTransactionalMessage({
      workspaceId: fixture.workspace.id,
      to: RECIPIENT,
      from: "Chute <hello@example.com>",
      subject: "Another",
      text: "Another",
      enqueue: async () => {},
    })
    const sesMessageId = `ses-${crypto.randomUUID()}`
    await markMessageSent(message.id, sesMessageId)
    await ingest(buildBounceEvent({ sesMessageId }, "Permanent"))

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.contact.status).toBe("complained")
    expect(state.suppressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reason: "complaint", workspaceId: fixture.workspace.id }),
        expect.objectContaining({ reason: "bounce", workspaceId: null }),
      ]),
    )
  })

  test("adds the workspace's complaint beside the account-wide bounce, with its event", async () => {
    await using fixture = await createTestWorkspace()
    const first = await createSentMessage(fixture.workspace.id)
    await ingest(buildBounceEvent(first.mail, "Permanent"))

    const { message } = await createTransactionalMessage({
      workspaceId: fixture.workspace.id,
      to: RECIPIENT,
      from: "Chute <hello@example.com>",
      subject: "Another",
      text: "Another",
      enqueue: async () => {},
    })
    const sesMessageId = `ses-${crypto.randomUUID()}`
    await markMessageSent(message.id, sesMessageId)
    await ingest(buildComplaintEvent({ sesMessageId, messageId: message.id }))

    const state = await getState(fixture.workspace.id, message.id)
    const complaint = state.events.find(event => event.type === "complaint")
    expect(state.contact.status).toBe("complained")
    expect(state.suppressions).toHaveLength(2)
    expect(state.suppressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reason: "bounce", workspaceId: null }),
        expect.objectContaining({
          reason: "complaint",
          eventId: complaint?.id,
          workspaceId: fixture.workspace.id,
        }),
      ]),
    )
  })

  test("finds the message by its tag before the worker stored the SES id", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id, {
      isSesIdStored: false,
    })

    expect(await ingest(buildDeliveryEvent(mail))).toBe("recorded")
    await markMessageSent(message.id, mail.sesMessageId)

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.message).toMatchObject({
      status: "delivered",
      sesMessageId: mail.sesMessageId,
    })
    expect(state.events).toHaveLength(1)
  })

  test("ignores a tag that names a message sent under another SES id", async () => {
    await using fixture = await createTestWorkspace()
    const { message } = await createSentMessage(fixture.workspace.id)
    const mail = { sesMessageId: `ses-${crypto.randomUUID()}`, messageId: message.id }

    expect(await ingest(buildDeliveryEvent(mail))).toBe("unknown-message")
  })
})

describe.skipIf(skipWithoutPostgres)("pollEventQueue", () => {
  test("records each message in the batch and deletes every handled one", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)
    const queue = createFakeEventQueue([
      wrapInSnsEnvelope(buildDeliveryEvent(mail)),
      buildDeliveryEvent(mail),
      "not json",
      wrapInSnsEnvelope({}, "SubscriptionConfirmation"),
    ])

    expect(await pollEventQueue(queue, new AbortController().signal)).toBe(4)

    expect(queue.deleted).toEqual(["receipt-0", "receipt-1", "receipt-2", "receipt-3"])
    expect((await getState(fixture.workspace.id, message.id)).events).toHaveLength(1)
  })

  test("records each event under the queue's stream", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)
    const queue = createFakeEventQueue([buildDeliveryEvent(mail)], { stream: "marketing" })

    await pollEventQueue(queue, new AbortController().signal)

    const state = await getState(fixture.workspace.id, message.id)
    expect(state.events).toEqual([expect.objectContaining({ stream: "marketing" })])
  })
})

/**
 * A bounce Postgres refuses to store: a text or JSON value may not hold a NUL character, so
 * recording it throws on every attempt, as a poison message does.
 */
function buildUnstorableEvent(mail: { sesMessageId: string; messageId: string }) {
  const event = buildBounceEvent(mail, "Permanent")
  const [recipient] = event.bounce.bouncedRecipients
  if (recipient) recipient.diagnosticCode = "smtp; 550 \u0000"

  return event
}

describe.skipIf(skipWithoutPostgres)("pollEventQueue failures", () => {
  test("leaves a message that fails on the queue and deletes the rest of the batch", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)
    const queue = createFakeEventQueue([
      buildDeliveryEvent(mail),
      buildUnstorableEvent(mail),
      buildComplaintEvent(mail),
    ])

    expect(await pollEventQueue(queue, new AbortController().signal)).toBe(3)

    expect(queue.deleted).toEqual(["receipt-0", "receipt-2"])
    const state = await getState(fixture.workspace.id, message.id)
    expect(state.events.map(event => event.type).toSorted()).toEqual(["complaint", "delivery"])
  })

  test("leaves a failing message for the dead-letter queue at its redrive limit", async () => {
    await using fixture = await createTestWorkspace()
    const { mail } = await createSentMessage(fixture.workspace.id)
    const queue = createFakeEventQueue([buildUnstorableEvent(mail)], { receiveCount: 5 })

    await pollEventQueue(queue, new AbortController().signal)

    expect(queue.deleted).toEqual([])
  })

  test("deletes a message that keeps failing on a queue without a dead-letter queue", async () => {
    await using fixture = await createTestWorkspace()
    const { message, mail } = await createSentMessage(fixture.workspace.id)
    const queue = createFakeEventQueue([buildUnstorableEvent(mail)], { receiveCount: 10 })
    const logged = spyOn(console, "error").mockImplementation(() => {})
    let line = ""

    try {
      await pollEventQueue(queue, new AbortController().signal)
      line = logged.mock.calls.map(call => call.join(" ")).join("\n")
    } finally {
      logged.mockRestore()
    }

    expect(queue.deleted).toEqual(["receipt-0"])
    expect((await getState(fixture.workspace.id, message.id)).events).toEqual([])
    expect(line).toContain(`SES bounce event for ${mail.sesMessageId}`)
    expect(line).toContain("after 10 failed receives")
    expect(line).not.toContain("reader@example.com")
  })
})

describe("startEventConsumer", () => {
  test("starts nothing without a queue", async () => {
    const consumer = startEventConsumer([])

    expect(await consumer.stop()).toBeUndefined()
  })

  test("aborts a long poll in flight when stopped", async () => {
    const queue = createFakeEventQueue([])
    const consumer = startEventConsumer([queue])

    expect(await consumer.stop()).toBeUndefined()
  })
})
