import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import { createTransactionalMessage } from "@chute/database/messages"
import { contacts, messages, workspaces } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace, findRejection } from "@chute/database/test-workspace"
import { findWorkspaceTokenSecret } from "@chute/database/workspaces"
import type { EmailTransport } from "@underpin/email"
import { and, eq, sql } from "drizzle-orm"
import { fromDrizzle } from "pg-boss"
import { STREAM_OFF_REASONS } from "../lib/email-transport"
import { createFakeSesTransport, PERMANENT_FAILURE, TRANSIENT_FAILURE } from "../lib/fake-ses"
import { defineJob, enqueue, type JobDefinition } from "../lib/jobs"
import { verifyUnsubscribeToken } from "../lib/link-tokens"
import { startTestJobs, stopTestJobs } from "../lib/test-jobs"
import { createPublicClient } from "../test-public"
import { createSendEmailJob, sendMessage } from "./send-email"

type SendEmailJob = ReturnType<typeof createSendEmailJob>

const transport = createFakeSesTransport()
const marketingTransport = createFakeSesTransport()

// Each stream has its own fake, so a test sees which account a send went through.
const TRANSPORTS = { transactional: transport, marketing: marketingTransport }

const RETRY = { isFinalAttempt: false }
const FINAL = { isFinalAttempt: true }

// The worker polls every second, and each retry waits for the next poll.
const QUEUE_TIMEOUT_MS = 15_000

// One retry, at once, so the whole retry path runs in a few seconds.
const FAST_RETRY = { retryLimit: 1, retryDelay: 0, retryBackoff: false, expireInSeconds: 60 }

async function getMessage(id: string) {
  return requireRow(await db.select().from(messages).where(eq(messages.id, id)).limit(1))
}

/**
 * A message on the workspace. With a job, it is queued on that job's real queue. Without one, it
 * is stored without a job, so only the test sends it.
 */
async function createQueuedMessage(workspaceId: string, job?: SendEmailJob) {
  const { message } = await createTransactionalMessage({
    workspaceId,
    to: "reader@example.com",
    from: "Chute <hello@example.com>",
    replyTo: "support@example.com",
    subject: "Reset your password",
    html: "<p>Reset</p>",
    text: "Reset",
    enqueue: async (transaction, messageId) => {
      if (job) await enqueue(job, { messageId }, { db: fromDrizzle(transaction, sql) })
    },
  })

  return message
}

/** Reads the message until it leaves `queued`. */
async function waitForSettled(id: string) {
  const deadline = Date.now() + QUEUE_TIMEOUT_MS

  while (Date.now() < deadline) {
    const message = await getMessage(id)
    if (message.status !== "queued") return message
    await Bun.sleep(200)
  }

  throw new Error(`The message ${id} was still queued after ${QUEUE_TIMEOUT_MS} ms`)
}

/** A send queue of the test's own, on the throwaway pg-boss schema. */
function defineTestSendJob(retry: JobDefinition<unknown>["retry"], transport: EmailTransport) {
  return defineJob(
    createSendEmailJob({
      name: `email.send.test-${crypto.randomUUID()}`,
      retry,
      transports: { transactional: transport, marketing: undefined },
    }),
  )
}

beforeEach(() => {
  transport.reset()
  marketingTransport.reset()
})

describe.skipIf(skipWithoutPostgres)("sendMessage", () => {
  test("sends through the transport and records the SES message id", async () => {
    await using fixture = await createTestWorkspace()
    const { id } = await createQueuedMessage(fixture.workspace.id)

    await sendMessage(id, RETRY, TRANSPORTS)

    const [sent] = transport.sent
    expect(sent?.message).toMatchObject({
      from: "Chute <hello@example.com>",
      to: "reader@example.com",
      replyTo: "support@example.com",
      subject: "Reset your password",
      html: "<p>Reset</p>",
      text: "Reset",
      tags: { message_id: id, workspace_id: fixture.workspace.id },
    })
    expect(await getMessage(id)).toMatchObject({
      status: "sent",
      statusReason: null,
      sesMessageId: sent?.messageId,
      attempts: 1,
      sentAt: expect.any(Date),
    })
  })

  test("throws on a refusal worth retrying, keeps the message queued and sends on the retry", async () => {
    await using fixture = await createTestWorkspace()
    const { id } = await createQueuedMessage(fixture.workspace.id)
    transport.failNext(TRANSIENT_FAILURE)

    expect(await findRejection(sendMessage(id, RETRY, TRANSPORTS))).toContain("will be retried")
    expect(await getMessage(id)).toMatchObject({
      status: "queued",
      statusReason: expect.stringContaining("throttled"),
      attempts: 1,
    })

    await sendMessage(id, RETRY, TRANSPORTS)

    expect(transport.sent).toHaveLength(1)
    expect(await getMessage(id)).toMatchObject({ status: "sent", statusReason: null, attempts: 2 })
  })

  test("marks a permanent refusal failed with its reason, without throwing", async () => {
    await using fixture = await createTestWorkspace()
    const { id } = await createQueuedMessage(fixture.workspace.id)
    transport.failNext(PERMANENT_FAILURE)

    await sendMessage(id, RETRY, TRANSPORTS)

    expect(transport.sent).toHaveLength(0)
    expect(await getMessage(id)).toMatchObject({
      status: "failed",
      statusReason: "ses-rejected (MessageRejected): Amazon SES refused the email.",
      attempts: 1,
    })
  })

  test("marks the message failed when the final attempt is refused for a retryable reason", async () => {
    await using fixture = await createTestWorkspace()
    const { id } = await createQueuedMessage(fixture.workspace.id)
    transport.failNext(TRANSIENT_FAILURE)

    await sendMessage(id, FINAL, TRANSPORTS)

    const message = await getMessage(id)
    expect(message.status).toBe("failed")
    expect(message.statusReason).toStartWith("Every retry failed.")
    expect(message.statusReason).toContain("throttled")
  })

  test("sends a message once when its job runs twice", async () => {
    await using fixture = await createTestWorkspace()
    const { id } = await createQueuedMessage(fixture.workspace.id)

    await sendMessage(id, RETRY, TRANSPORTS)
    await sendMessage(id, RETRY, TRANSPORTS)

    expect(transport.sent).toHaveLength(1)
    expect((await getMessage(id)).attempts).toBe(1)
  })

  test("does nothing for a message that no longer exists", async () => {
    await sendMessage("msg_missing", RETRY, TRANSPORTS)

    expect(transport.sent).toHaveLength(0)
  })
})

/** A message for a topic of the public client's workspace, stored without a job. */
async function createTopicMessage(
  client: Awaited<ReturnType<typeof createPublicClient>>,
  to = "reader@example.com",
) {
  const { message } = await createTransactionalMessage({
    workspaceId: client.workspaceId,
    to,
    from: "Example News <news@example.com>",
    subject: "This week",
    html: '<p>News</p><a href="{{unsubscribe_url}}">Unsubscribe</a>',
    text: "News. Unsubscribe: {{ unsubscribe_url }}",
    topic: client.report,
    enqueue: async () => {},
  })

  return message
}

describe.skipIf(skipWithoutPostgres)("sendMessage for a topic", () => {
  test("adds the one-click headers and fills the placeholder with the same link", async () => {
    await using client = await createPublicClient()
    const { id } = await createTopicMessage(client)

    await sendMessage(id, RETRY, TRANSPORTS)

    const sent = transport.sent[0]?.message
    const header = sent?.headers?.["List-Unsubscribe"] ?? ""
    const url = header.slice(1, -1)
    expect(header).toStartWith(`<https://${client.publicDomain}/unsubscribe/`)
    expect(sent?.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
    expect(sent?.html).toBe(`<p>News</p><a href="${url}">Unsubscribe</a>`)
    expect(sent?.text).toBe(`News. Unsubscribe: ${url}`)

    const secret = (await findWorkspaceTokenSecret(client.workspaceId)) ?? ""
    expect(verifyUnsubscribeToken(secret, url.split("/").at(-1) ?? "")).toEqual({
      contactId: client.contact.id,
      topicId: client.report.id,
    })
    // The stored bodies keep the placeholder: the link is made for each send.
    expect((await getMessage(id)).html).toContain("{{unsubscribe_url}}")
  })

  test("sends to a recipient that had no contact through the contact the store created", async () => {
    await using client = await createPublicClient()
    const { id } = await createTopicMessage(client, "new-reader@example.com")

    await sendMessage(id, RETRY, TRANSPORTS)

    const contact = requireRow(
      await db
        .select()
        .from(contacts)
        .where(
          and(
            eq(contacts.workspaceId, client.workspaceId),
            eq(contacts.email, "new-reader@example.com"),
          ),
        )
        .limit(1),
    )
    expect(contact).toMatchObject({ status: "active", source: "send" })
    expect(await getMessage(id)).toMatchObject({ status: "sent", contactId: contact.id })
    expect(transport.sent[0]?.message.headers?.["List-Unsubscribe"]).toBeString()
  })

  test("never sends to a contact deleted after the send was stored, nor brings it back", async () => {
    await using client = await createPublicClient()
    const { id } = await createTopicMessage(client)
    await db.delete(contacts).where(eq(contacts.id, client.contact.id))

    await sendMessage(id, RETRY, TRANSPORTS)

    expect(transport.sent).toHaveLength(0)
    expect(await getMessage(id)).toMatchObject({
      status: "failed",
      statusReason: "The contact was deleted before the send.",
    })
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspaceId))).toBe(0)
  })

  test("marks the send failed when the workspace lost its public domain", async () => {
    await using client = await createPublicClient()
    const { id } = await createTopicMessage(client)
    await db
      .update(workspaces)
      .set({ publicDomain: null })
      .where(eq(workspaces.id, client.workspaceId))

    await sendMessage(id, RETRY, TRANSPORTS)

    expect(transport.sent).toHaveLength(0)
    expect(await getMessage(id)).toMatchObject({
      status: "failed",
      statusReason:
        "The workspace has no public domain, which the unsubscribe link of a topic send needs.",
    })
  })

  test("adds no headers to a send without a topic", async () => {
    await using fixture = await createTestWorkspace()
    const { id } = await createQueuedMessage(fixture.workspace.id)

    await sendMessage(id, RETRY, TRANSPORTS)

    expect(transport.sent[0]?.message.headers).toBeUndefined()
  })
})

/** Moves a stored message to the marketing stream, as a broadcast would store it. */
async function moveToMarketing(id: string) {
  await db.update(messages).set({ stream: "marketing" }).where(eq(messages.id, id))
}

describe.skipIf(skipWithoutPostgres)("sendMessage by stream", () => {
  test("sends a marketing message through the marketing account only", async () => {
    await using fixture = await createTestWorkspace()
    const { id } = await createQueuedMessage(fixture.workspace.id)
    await moveToMarketing(id)

    await sendMessage(id, RETRY, TRANSPORTS)

    expect(marketingTransport.sent).toHaveLength(1)
    expect(transport.sent).toHaveLength(0)
    expect(await getMessage(id)).toMatchObject({
      status: "sent",
      sesMessageId: marketingTransport.sent[0]?.messageId,
    })
  })

  test("sends a transactional message through the transactional account only", async () => {
    await using fixture = await createTestWorkspace()
    const { id } = await createQueuedMessage(fixture.workspace.id)

    await sendMessage(id, RETRY, TRANSPORTS)

    expect(transport.sent).toHaveLength(1)
    expect(marketingTransport.sent).toHaveLength(0)
  })

  test("fails a marketing message while the marketing stream is off", async () => {
    await using fixture = await createTestWorkspace()
    const { id } = await createQueuedMessage(fixture.workspace.id)
    await moveToMarketing(id)

    await sendMessage(id, RETRY, { transactional: transport, marketing: undefined })

    expect(transport.sent).toHaveLength(0)
    expect(await getMessage(id)).toMatchObject({
      status: "failed",
      statusReason: STREAM_OFF_REASONS.marketing,
    })
  })

  test("links a marketing message's unsubscribe to the marketing domain", async () => {
    await using client = await createPublicClient()
    const marketingDomain = `marketing-${client.publicDomain}`
    await db
      .update(workspaces)
      .set({ marketingDomain })
      .where(eq(workspaces.id, client.workspaceId))
    const { id } = await createTopicMessage(client)
    await moveToMarketing(id)

    await sendMessage(id, RETRY, TRANSPORTS)

    const header = marketingTransport.sent[0]?.message.headers?.["List-Unsubscribe"]
    expect(header).toStartWith(`<https://${marketingDomain}/unsubscribe/`)
  })

  test("fails a marketing message for a topic when the workspace has no marketing domain", async () => {
    await using client = await createPublicClient()
    const { id } = await createTopicMessage(client)
    await moveToMarketing(id)

    await sendMessage(id, RETRY, TRANSPORTS)

    expect(marketingTransport.sent).toHaveLength(0)
    expect(await getMessage(id)).toMatchObject({
      status: "failed",
      statusReason:
        "The workspace has no marketing domain, which the unsubscribe link of a marketing send needs.",
    })
  })
})

describe.skipIf(skipWithoutPostgres)("the email.send queue", () => {
  const queueTransport = createFakeSesTransport()
  const retryingJob = defineTestSendJob(FAST_RETRY, queueTransport)
  const throwingJob = defineTestSendJob(
    { ...FAST_RETRY, retryLimit: 0 },
    { send: () => Promise.reject(new Error("Socket closed")) },
  )

  beforeAll(async () => {
    await startTestJobs()
  })

  afterAll(async () => {
    await stopTestJobs()
  })

  beforeEach(() => queueTransport.reset())

  test(
    "retries a refusal worth retrying, then sends",
    async () => {
      await using fixture = await createTestWorkspace()
      queueTransport.failNext(TRANSIENT_FAILURE)

      const { id } = await createQueuedMessage(fixture.workspace.id, retryingJob)

      expect(await waitForSettled(id)).toMatchObject({ status: "sent", attempts: 2 })
      expect(queueTransport.sent).toHaveLength(1)
    },
    QUEUE_TIMEOUT_MS + 5000,
  )

  test(
    "marks the message failed when every retry is refused",
    async () => {
      await using fixture = await createTestWorkspace()
      queueTransport.failNext(TRANSIENT_FAILURE, TRANSIENT_FAILURE)

      const { id } = await createQueuedMessage(fixture.workspace.id, retryingJob)

      const message = await waitForSettled(id)
      expect(message).toMatchObject({ status: "failed", attempts: 2 })
      expect(message.statusReason).toStartWith("Every retry failed.")
      expect(queueTransport.sent).toHaveLength(0)
    },
    QUEUE_TIMEOUT_MS + 5000,
  )

  test(
    "marks the message failed when the final attempt throws",
    async () => {
      await using fixture = await createTestWorkspace()

      const { id } = await createQueuedMessage(fixture.workspace.id, throwingJob)

      expect(await waitForSettled(id)).toMatchObject({
        status: "failed",
        statusReason: "The send stopped with an internal error.",
        attempts: 1,
      })
    },
    QUEUE_TIMEOUT_MS + 5000,
  )
})
