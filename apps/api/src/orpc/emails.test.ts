import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import {
  contacts,
  domains,
  messages,
  subscriptions,
  suppressions,
  topics,
  workspaces,
} from "@chute/database/schema"
import {
  createTestBlock,
  createTestDisposableDomain,
  createTestDomain,
} from "@chute/database/test-address-checks"
import { createTestMessage } from "@chute/database/test-messages"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { eq } from "drizzle-orm"
import { startTestJobs, stopTestJobs } from "../lib/test-jobs"
import { createTestKey, requestApp, requestJson } from "../test-api"

interface MessageBody {
  id: string
  rejectReason: string | null
  to: string
  from: string
  status: string
  statusReason: string | null
  skipReason: string | null
  attempts: number
}

const EMAIL = {
  to: "Reader@Example.com",
  from: "Chute <hello@example.com>",
  subject: "Reset your password",
  html: "<p>Reset</p>",
  text: "Reset",
  templateKey: "password-reset",
}

// The worker polls every second. Ten seconds leaves room for a slow CI runner.
const SEND_TIMEOUT_MS = 10_000

const WORKSPACE_SENDER = "Workspace <team@example.com>"

/**
 * A workspace with a `send` key, and the path its emails live under. Its sender is on
 * `example.com`, the domain the test emails send from, unless the test passes null. It has a
 * public domain, which a send with a topic needs.
 */
async function createSender(transactionalFrom: string | null = WORKSPACE_SENDER) {
  return await createTestWorkspace(async fixture => {
    await db
      .update(workspaces)
      .set({ transactionalFrom, publicDomain: `${fixture.workspace.slug}.news.example.com` })
      .where(eq(workspaces.id, fixture.workspace.id))
    const { token } = await createTestKey(fixture.workspace.id, ["send"])

    return {
      token,
      workspace: fixture.workspace,
      path: `/v1/workspaces/${fixture.workspace.slug}/emails`,
      [Symbol.asyncDispose]: fixture[Symbol.asyncDispose],
    }
  })
}

async function postEmail(path: string, token: string, body: object) {
  return await requestJson<MessageBody>(path, { method: "POST", token, body })
}

/** Reads the message until it leaves `queued`, as an app polling `GET /emails/:id` does. */
async function waitForSend(path: string, token: string) {
  const deadline = Date.now() + SEND_TIMEOUT_MS

  while (Date.now() < deadline) {
    const message = (await (await requestApp(path, { token })).json()) as MessageBody
    if (message.status !== "queued") return message
    await Bun.sleep(200)
  }

  throw new Error(`The message at ${path} was still queued after ${SEND_TIMEOUT_MS} ms`)
}

describe.skipIf(skipWithoutPostgres)("POST /emails", () => {
  beforeAll(async () => {
    await startTestJobs()
  })

  afterAll(async () => {
    await stopTestJobs()
  })

  test(
    "accepts an email with 202, queues it and the worker sends it",
    async () => {
      await using sender = await createSender()

      const created = await postEmail(sender.path, sender.token, EMAIL)
      const { id } = created.body

      expect(created.status).toBe(202)
      expect(id).toStartWith("msg_")
      expect(created.body).toMatchObject({
        to: "reader@example.com",
        status: "queued",
        attempts: 0,
      })

      const sent = await waitForSend(`${sender.path}/${id}`, sender.token)
      expect(sent).toMatchObject({ status: "sent", attempts: 1, sesMessageId: expect.any(String) })
    },
    SEND_TIMEOUT_MS + 5000,
  )

  test("returns the first message for a repeated dedupe key", async () => {
    await using sender = await createSender()
    const body = { ...EMAIL, dedupeKey: "reset-42" }

    const first = await postEmail(sender.path, sender.token, body)
    const second = await postEmail(sender.path, sender.token, { ...body, subject: "Changed" })

    expect(second.status).toBe(202)
    expect(second.body.id).toBe(first.body.id)
    expect(await db.$count(messages, eq(messages.workspaceId, sender.workspace.id))).toBe(1)
  })

  test("returns the stored message for a repeated dedupe key after its topic was deleted", async () => {
    await using sender = await createSender()
    const topic = requireRow(
      await db
        .insert(topics)
        .values({
          workspaceId: sender.workspace.id,
          key: "weekly-report",
          name: "Weekly report",
          kind: "notification",
          defaultSubscribed: true,
        })
        .returning(),
    )
    const body = { ...EMAIL, topic: "weekly-report", dedupeKey: "report-7" }

    const first = await postEmail(sender.path, sender.token, body)
    await db.update(topics).set({ deletedAt: new Date() }).where(eq(topics.id, topic.id))
    const retry = await postEmail(sender.path, sender.token, body)
    const fresh = await postEmail(sender.path, sender.token, { ...body, dedupeKey: "report-8" })

    expect(retry.status).toBe(202)
    expect(retry.body.id).toBe(first.body.id)
    expect(fresh.status).toBe(400)
  })

  test("stores a suppressed address as skipped and never sends it", async () => {
    await using sender = await createSender()
    await db.insert(suppressions).values({
      workspaceId: sender.workspace.id,
      email: "reader@example.com",
      reason: "complaint",
    })

    const created = await postEmail(sender.path, sender.token, EMAIL)

    expect(created.status).toBe(202)
    expect(created.body).toMatchObject({ status: "skipped", skipReason: "suppressed", attempts: 0 })
    expect(created.body.statusReason).toContain("complaint")
  })

  test("skips a send with a topic the contact unsubscribed from", async () => {
    await using sender = await createSender()
    const workspaceId = sender.workspace.id
    const topic = requireRow(
      await db
        .insert(topics)
        .values({
          workspaceId,
          key: "weekly-report",
          name: "Weekly report",
          kind: "notification",
          defaultSubscribed: true,
        })
        .returning(),
    )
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

    const created = await postEmail(sender.path, sender.token, { ...EMAIL, topic: "weekly-report" })

    expect(created.status).toBe(202)
    expect(created.body).toMatchObject({
      status: "skipped",
      skipReason: "unsubscribed",
      attempts: 0,
    })
  })

  test("queues a send with a default-on topic for an address without a choice", async () => {
    await using sender = await createSender()
    await db.insert(topics).values({
      workspaceId: sender.workspace.id,
      key: "weekly-report",
      name: "Weekly report",
      kind: "notification",
      defaultSubscribed: true,
    })

    const created = await postEmail(sender.path, sender.token, { ...EMAIL, topic: "weekly-report" })

    expect(created.status).toBe(202)
    expect(created.body).toMatchObject({ status: "queued", skipReason: null })
  })

  test("answers 400 for a topic send while the workspace has no public domain", async () => {
    await using sender = await createSender()
    await db
      .update(workspaces)
      .set({ publicDomain: null })
      .where(eq(workspaces.id, sender.workspace.id))
    await db
      .insert(topics)
      .values({ workspaceId: sender.workspace.id, key: "news", name: "News", kind: "notification" })

    const created = await postEmail(sender.path, sender.token, { ...EMAIL, topic: "news" })

    expect(created.status).toBe(400)
    expect(await db.$count(messages, eq(messages.workspaceId, sender.workspace.id))).toBe(0)
  })

  test("answers 400 for an unsubscribe placeholder in a send without a topic", async () => {
    await using sender = await createSender()

    for (const body of [
      { ...EMAIL, html: '<a href="{{unsubscribe_url}}">Unsubscribe</a>' },
      { ...EMAIL, text: "Unsubscribe: {{ unsubscribe_url }}" },
    ]) {
      expect((await postEmail(sender.path, sender.token, body)).status).toBe(400)
    }
    expect(await db.$count(messages, eq(messages.workspaceId, sender.workspace.id))).toBe(0)
  })

  test("answers 400 for a topic of another workspace", async () => {
    await using sender = await createSender()
    await using other = await createTestWorkspace()
    await db
      .insert(topics)
      .values({ workspaceId: other.workspace.id, key: "news", name: "News", kind: "marketing" })

    const created = await postEmail(sender.path, sender.token, { ...EMAIL, topic: "news" })

    expect(created.status).toBe(400)
    expect(await db.$count(messages, eq(messages.workspaceId, sender.workspace.id))).toBe(0)
  })

  test("sends from the workspace's sender when the request names none", async () => {
    await using sender = await createSender()
    const { from: _, ...withoutFrom } = EMAIL

    const created = await postEmail(sender.path, sender.token, withoutFrom)

    expect(created.status).toBe(202)
    expect(created.body.from).toBe(WORKSPACE_SENDER)
  })

  test("answers 403 for a sender outside the workspace's domains", async () => {
    await using sender = await createSender()

    for (const from of ["Bank <security@bank.example>", "Other <hello@sub.example.com>"]) {
      const response = await requestApp(sender.path, {
        method: "POST",
        token: sender.token,
        body: { ...EMAIL, from },
      })
      expect(response.status).toBe(403)
    }
    expect(await db.$count(messages, eq(messages.workspaceId, sender.workspace.id))).toBe(0)
  })

  test("accepts a sender on a verified transactional domain of the workspace", async () => {
    await using sender = await createSender(null)
    await db.insert(domains).values({
      workspaceId: sender.workspace.id,
      name: "Mail.Example.org",
      stream: "transactional",
      identityStatus: "success",
    })

    const verified = await postEmail(sender.path, sender.token, {
      ...EMAIL,
      from: "App <hello@mail.example.org>",
    })

    expect(verified.status).toBe(202)
  })

  test("answers 400 without a sender anywhere", async () => {
    await using sender = await createSender(null)
    const { from: _, ...withoutFrom } = EMAIL

    const response = await requestApp(sender.path, {
      method: "POST",
      token: sender.token,
      body: withoutFrom,
    })

    expect(response.status).toBe(400)
  })

  test("answers 400 without a body or a valid sender, with an unknown topic or a broken subject", async () => {
    await using sender = await createSender()
    const { html: _html, text: _text, ...withoutBody } = EMAIL

    const invalid = [
      withoutBody,
      { ...EMAIL, from: "Chute" },
      { ...EMAIL, from: "security@bank.example, Chute <hello@example.com>" },
      { ...EMAIL, from: "Chute <hello@example.com>\r\nBcc: victim@example.net" },
      { ...EMAIL, subject: "Hello\r\nBcc: victim@example.net" },
      { ...EMAIL, topic: "product-updates" },
    ]

    for (const body of invalid) {
      const response = await requestApp(sender.path, { method: "POST", token: sender.token, body })
      expect(response.status).toBe(400)
    }
    expect(await db.$count(messages, eq(messages.workspaceId, sender.workspace.id))).toBe(0)
  })

  test("accepts a large HTML body and answers 413 past the send limit", async () => {
    await using sender = await createSender()

    const large = await postEmail(sender.path, sender.token, {
      ...EMAIL,
      html: `<p>${"x".repeat(512 * 1024)}</p>`,
    })
    const oversized = await requestApp(sender.path, {
      method: "POST",
      token: sender.token,
      body: { ...EMAIL, html: `<p>${"x".repeat(3 * 1024 * 1024)}</p>` },
    })

    expect(large.status).toBe(202)
    expect(oversized.status).toBe(413)
  })

  test("answers 403 to a key without the send scope", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["contacts"])

    const response = await requestApp(`/v1/workspaces/${fixture.workspace.slug}/emails`, {
      method: "POST",
      token,
      body: EMAIL,
    })

    expect(response.status).toBe(403)
  })
})

interface RejectionBody {
  code: string
  status: number
  message: string
  data: { reason: string; messageId?: string }
}

describe.skipIf(skipWithoutPostgres)("POST /emails address checks", () => {
  beforeAll(async () => {
    await startTestJobs()
  })

  afterAll(async () => {
    await stopTestJobs()
  })

  /** Sends to the address and answers the 422's body and the message it stored. */
  async function sendRejected(to: string, extra: object = {}) {
    await using sender = await createSender()
    const response = await requestJson<RejectionBody>(sender.path, {
      method: "POST",
      token: sender.token,
      body: { ...EMAIL, to, ...extra },
    })
    const [message] = await db
      .select()
      .from(messages)
      .where(eq(messages.workspaceId, sender.workspace.id))
      .limit(1)

    return { ...response, message }
  }

  test("stores a send to a malformed address as failed and answers 422 invalid_format", async () => {
    const { status, body, message } = await sendRejected("reader@example-.com")

    expect(status).toBe(422)
    expect(body).toMatchObject({ code: "ADDRESS_REJECTED", data: { reason: "invalid_format" } })
    expect(message).toMatchObject({
      id: body.data.messageId,
      status: "failed",
      rejectReason: "invalid_format",
      statusReason: "The address is not one a mail server accepts.",
      attempts: 0,
    })
  })

  test("answers 422 no_mail_host for a domain without a mail server", async () => {
    const { status, body, message } = await sendRejected("reader@nowhere.invalid")

    expect(status).toBe(422)
    expect(body.data.reason).toBe("no_mail_host")
    expect(message).toMatchObject({ status: "failed", rejectReason: "no_mail_host" })
  })

  test("answers 422 disposable for a disposable email domain, transactional included", async () => {
    await using disposable = await createTestDisposableDomain()

    const { status, body, message } = await sendRejected(`reader@${disposable.domain}`)

    expect(status).toBe(422)
    expect(body.data.reason).toBe("disposable")
    expect(message).toMatchObject({ status: "failed", rejectReason: "disposable" })
  })

  test("skips the disposable check for an address the workspace delivered to before", async () => {
    await using disposable = await createTestDisposableDomain()
    await using sender = await createSender()
    const to = `reader@${disposable.domain}`
    await createTestMessage(sender.workspace.id, { to, status: "bounced" })

    const first = await requestApp(sender.path, {
      method: "POST",
      token: sender.token,
      body: { ...EMAIL, to },
    })
    expect(first.status).toBe(422)

    await createTestMessage(sender.workspace.id, { to, status: "delivered" })
    const response = await requestApp(sender.path, {
      method: "POST",
      token: sender.token,
      body: { ...EMAIL, to },
    })

    expect(response.status).toBe(202)
    expect(((await response.json()) as MessageBody).rejectReason).toBeNull()
  })

  test("answers 422 blocked for a blocked address and for an address on a blocked domain", async () => {
    const domain = createTestDomain()
    const blocked = `reader@${createTestDomain()}`
    await using _address = await createTestBlock("address", blocked)
    await using _domain = await createTestBlock("domain", domain)

    const address = await sendRejected(blocked.toUpperCase())
    const onDomain = await sendRejected(`jane@mail.${domain}`)

    expect(address.status).toBe(422)
    expect(address.body.data.reason).toBe("blocked")
    expect(onDomain.body.data.reason).toBe("blocked")
    expect(onDomain.message).toMatchObject({ status: "failed", rejectReason: "blocked" })
  })

  test("answers the same 422 for a repeated dedupe key and stores one message", async () => {
    await using sender = await createSender()
    const body = { ...EMAIL, to: "reader@nowhere.invalid", dedupeKey: "welcome-1" }

    const first = await requestApp(sender.path, { method: "POST", token: sender.token, body })
    const second = await requestApp(sender.path, { method: "POST", token: sender.token, body })

    expect(first.status).toBe(422)
    expect(second.status).toBe(422)
    expect(await second.json()).toEqual(await first.json())
    expect(await db.$count(messages, eq(messages.workspaceId, sender.workspace.id))).toBe(1)
  })

  test("answers 400, and stores nothing, for a bad request to a refused address", async () => {
    await using sender = await createSender()

    const created = await postEmail(sender.path, sender.token, {
      ...EMAIL,
      to: "reader@nowhere.invalid",
      topic: "missing",
    })

    expect(created.status).toBe(400)
    expect(await db.$count(messages, eq(messages.workspaceId, sender.workspace.id))).toBe(0)
  })
})

describe.skipIf(skipWithoutPostgres)("GET /emails/:id", () => {
  test("answers 404 for a message of another workspace, as for a missing one", async () => {
    await using own = await createSender()
    await using other = await createSender()
    const message = requireRow(
      await db
        .insert(messages)
        .values({ ...EMAIL, workspaceId: other.workspace.id, stream: "transactional" })
        .returning(),
    )

    expect((await requestApp(`${own.path}/${message.id}`, { token: own.token })).status).toBe(404)
    expect((await requestApp(`${own.path}/msg_missing`, { token: own.token })).status).toBe(404)
  })
})
