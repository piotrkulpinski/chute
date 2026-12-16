import { formatRejectReason, type RejectReason } from "@chute/core/address-checks"
import { normalizeEmail } from "@chute/core/email"
import { isSubscribed } from "@chute/core/topics"
import { getPagination } from "@underpin/utils"
import { and, desc, eq, getTableColumns, gte, inArray, like, or, sql } from "drizzle-orm"
import { isBlocked } from "./blocks"
import { upsertContact } from "./contacts"
import type { MessageStatus, Stream } from "./enums"
import { isUniqueViolation } from "./errors"
import { db, requireRow, type Transaction, type WorkspaceRecordKey } from "./index"
import type { PageOptions } from "./pagination"
import { broadcasts, contacts, events, messages, subscriptions, topics } from "./schema"
import { escapeLikePattern } from "./search"
import { findSuppression } from "./suppression-checks"

interface CreateTransactionalMessageOptions {
  workspaceId: string
  to: string
  from: string
  replyTo?: string
  subject: string
  html?: string
  text?: string
  templateKey?: string
  dedupeKey?: string
  /** The topic the send names. The message is skipped unless the contact is subscribed to it. */
  topic?: SendTopic
  /**
   * Why the address checks refused the recipient. The message is then stored `failed` with the
   * reason and never queued, so the refusal stays on record.
   */
  rejectReason?: RejectReason
  /**
   * Queues the send inside the transaction that stores the message, so a message is never left
   * queued without a job, and a job never points at a message that was rolled back.
   */
  enqueue: (transaction: Transaction, messageId: string) => Promise<unknown>
}

/** What a send needs of the topic it names. */
interface SendTopic {
  id: string
  key: string
  defaultSubscribed: boolean
}

/** The template key of a broadcast's test copy, which tells it apart from a copy sent to a list. */
const BROADCAST_TEST_TEMPLATE_KEY = "broadcast-test"

/** Why a broadcast's copy still queued when the broadcast was cancelled never went out. */
export const CANCELLED_COPY_REASON = "The broadcast was cancelled before this copy went out."

/** The columns a message is answered with. The bodies stay in the database. */
const MESSAGE_SELECT = {
  id: messages.id,
  stream: messages.stream,
  to: messages.to,
  toName: messages.toName,
  from: messages.from,
  replyTo: messages.replyTo,
  subject: messages.subject,
  templateKey: messages.templateKey,
  dedupeKey: messages.dedupeKey,
  status: messages.status,
  statusReason: messages.statusReason,
  skipReason: messages.skipReason,
  rejectReason: messages.rejectReason,
  sesMessageId: messages.sesMessageId,
  attempts: messages.attempts,
  sentAt: messages.sentAt,
  createdAt: messages.createdAt,
  updatedAt: messages.updatedAt,
  workspaceId: messages.workspaceId,
} as const

/** The message the workspace stored under the dedupe key, or undefined. */
export async function findMessageByDedupeKey(workspaceId: string, dedupeKey: string | undefined) {
  if (dedupeKey === undefined) return

  const [message] = await db
    .select(MESSAGE_SELECT)
    .from(messages)
    .where(and(eq(messages.workspaceId, workspaceId), eq(messages.dedupeKey, dedupeKey)))
  return message
}

/**
 * Whether the workspace delivered mail to the address before, sent through Chute or by its app
 * through SES directly. A transactional send to such an address skips the disposable domain check.
 */
export async function hasDeliveredMessage(workspaceId: string, email: string) {
  const [delivered] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.workspaceId, workspaceId),
        eq(messages.to, normalizeEmail(email)),
        eq(messages.status, "delivered"),
      ),
    )
    .limit(1)
  return delivered !== undefined
}

/** How many broadcast test copies the workspace stored since the given time. */
export async function countBroadcastTestMessages(workspaceId: string, since: Date) {
  return await db.$count(
    messages,
    and(
      eq(messages.workspaceId, workspaceId),
      eq(messages.templateKey, BROADCAST_TEST_TEMPLATE_KEY),
      gte(messages.createdAt, since),
    ),
  )
}

/** What a message stores when the address checks refused its recipient. */
function getRejection(reason: RejectReason) {
  return {
    status: "failed" as const,
    rejectReason: reason,
    statusReason: formatRejectReason(reason),
  }
}

// The contact statuses a marketing send without a topic still reaches: anyone who has not opted
// out, bounced or complained.
const MARKETING_CONTACT_STATUSES = new Set(["active", "pending"])

/**
 * The recipient's contact and, when the send must be skipped, why: a suppression of the
 * workspace or an account-wide one first, then a topic the contact is not subscribed to. An
 * address without a contact gets the topic's default. A marketing send without a topic, such as
 * a broadcast test, skips a contact that opted out, since unsubscribing writes no suppression.
 * With `requireActive`, as for a broadcast's copy, only an `active` contact is sent to.
 */
async function getRecipientCheck(
  workspaceId: string,
  to: string,
  topic: SendTopic | undefined,
  stream: Stream,
  { requireActive = false }: { requireActive?: boolean } = {},
) {
  const [suppression, [contact]] = await Promise.all([
    findSuppression(workspaceId, to),
    db
      .select({ id: contacts.id, status: contacts.status, subscription: subscriptions.status })
      .from(contacts)
      .leftJoin(
        subscriptions,
        topic
          ? and(eq(subscriptions.contactId, contacts.id), eq(subscriptions.topicId, topic.id))
          : sql`false`,
      )
      .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.email, to))),
  ])

  if (suppression) {
    return {
      contact,
      skip: {
        skipReason: "suppressed" as const,
        statusReason: `The address is suppressed after a ${suppression.reason}.`,
      },
    }
  }

  if (requireActive && contact?.status !== "active") {
    return {
      contact,
      skip: {
        skipReason: "unsubscribed" as const,
        statusReason: `The contact is ${contact?.status ?? "deleted"} and gets no broadcast.`,
      },
    }
  }

  if (!topic && stream === "marketing" && contact) {
    if (MARKETING_CONTACT_STATUSES.has(contact.status)) return { contact }

    return {
      contact,
      skip: {
        skipReason: "unsubscribed" as const,
        statusReason: `The contact is ${contact.status} and gets no marketing email.`,
      },
    }
  }

  const subscribed =
    !topic ||
    isSubscribed({
      defaultSubscribed: topic.defaultSubscribed,
      status: contact?.subscription ?? undefined,
      contactStatus: contact?.status,
    })
  if (subscribed) return { contact }

  return {
    contact,
    skip: {
      skipReason: "unsubscribed" as const,
      statusReason: `The contact is not subscribed to the topic "${topic.key}".`,
    },
  }
}

/**
 * The contact a topic send to an address without one creates (source `send`), so the send's
 * unsubscribe link has a contact to name and the opt-out it records outlives the send.
 */
async function createSendContact(workspaceId: string, email: string) {
  const result = await upsertContact(workspaceId, { email, source: "send" })
  if (!("contact" in result)) throw new Error("A contact without properties is never refused")

  return result.contact.id
}

/** Stores a message on its stream and queues its send, as `createTransactionalMessage` says. */
async function storeMessage({
  enqueue,
  topic,
  rejectReason,
  stream,
  ...options
}: CreateTransactionalMessageOptions & { stream: Stream }) {
  const { workspaceId, dedupeKey } = options
  const to = normalizeEmail(options.to)

  const existing = await findMessageByDedupeKey(workspaceId, dedupeKey)
  if (existing) return { message: existing, isDuplicate: true }

  const { contact, skip } = await getRecipientCheck(workspaceId, to, topic, stream)
  const isQueued = rejectReason === undefined && skip === undefined

  const data = {
    ...options,
    to,
    stream,
    contactId:
      contact?.id ?? (topic && isQueued ? await createSendContact(workspaceId, to) : undefined),
    topicId: topic?.id,
    ...(rejectReason === undefined
      ? skip && { status: "skipped" as const, ...skip }
      : getRejection(rejectReason)),
  }

  try {
    const message = await db.transaction(async transaction => {
      const created = requireRow(
        await transaction.insert(messages).values(data).returning(MESSAGE_SELECT),
      )
      if (isQueued) await enqueue(transaction, created.id)

      return created
    })

    return { message, isDuplicate: false }
  } catch (error) {
    // Two requests with one dedupe key raced, and the other stored its message first.
    const winner = isUniqueViolation(error)
      ? await findMessageByDedupeKey(workspaceId, dedupeKey)
      : undefined
    if (!winner) throw error

    return { message: winner, isDuplicate: true }
  }
}

/**
 * Stores a transactional email and queues its send. A dedupe key the workspace already used
 * returns that message instead, whatever its status. A recipient the address checks refused is
 * stored as `failed` with the `rejectReason`. An address on a suppression list, or a contact not
 * subscribed to the topic the send names, is stored as `skipped`. Neither is queued. A topic send
 * to an address without a contact creates one. `isDuplicate` tells a returned message from a new
 * one.
 */
export async function createTransactionalMessage(options: CreateTransactionalMessageOptions) {
  return await storeMessage({ ...options, stream: "transactional" })
}

/**
 * Stores one test copy of a broadcast on the marketing stream and queues its send. It names no
 * topic, so it reaches an address that never subscribed, but the suppression lists, the address
 * checks and the contact's status still hold: a test send cannot reach an address that bounced,
 * complained or unsubscribed.
 */
export async function createBroadcastTestMessage(
  options: Omit<CreateTransactionalMessageOptions, "topic" | "templateKey" | "dedupeKey">,
) {
  return await storeMessage({
    ...options,
    stream: "marketing",
    templateKey: BROADCAST_TEST_TEMPLATE_KEY,
  })
}

/** A message of the workspace, or undefined. */
export async function findMessage({ workspaceId, id }: WorkspaceRecordKey) {
  const [message] = await db
    .select(MESSAGE_SELECT)
    .from(messages)
    .where(and(eq(messages.id, id), eq(messages.workspaceId, workspaceId)))
  return message
}

/**
 * Counts one more send attempt and returns the message with its bodies, or undefined when the
 * message is gone or no longer queued, so a job that runs twice sends once. The blocks, the
 * suppression lists and the topic's subscription are checked again first: a retry can run
 * minutes after the send was stored, and an address blocked since then is marked `failed`, one
 * suppressed or unsubscribed since then `skipped`. A broadcast's copy is taken only while its
 * broadcast is `sending`, and comes with the broadcast's bodies, which it does not store itself.
 */
export async function startMessageAttempt(id: string) {
  const [queued] = await db
    .select({
      workspaceId: messages.workspaceId,
      to: messages.to,
      stream: messages.stream,
      topic: { id: topics.id, key: topics.key, defaultSubscribed: topics.defaultSubscribed },
      attempts: messages.attempts,
      statusReason: messages.statusReason,
      broadcastStatus: broadcasts.status,
    })
    .from(messages)
    .leftJoin(topics, eq(messages.topicId, topics.id))
    .leftJoin(broadcasts, eq(messages.broadcastId, broadcasts.id))
    .where(and(eq(messages.id, id), eq(messages.status, "queued")))
  if (!queued) return

  // A paused or cancelled broadcast's copy waits, untouched, for a person's decision.
  const isBroadcastCopy = queued.broadcastStatus !== null
  if (isBroadcastCopy && queued.broadcastStatus !== "sending") return

  // A broadcast's copy with an attempt and no reason is claimed by a run still waiting for SES.
  if (isBroadcastCopy && queued.attempts > 0 && queued.statusReason === null) return

  // A broadcast's copy changes only as it was read, so two runs that read it at once never both
  // claim it: the second finds the attempt counted and changes nothing.
  const where = and(
    eq(messages.id, id),
    eq(messages.status, "queued"),
    isBroadcastCopy ? eq(messages.attempts, queued.attempts) : undefined,
    isBroadcastCopy
      ? sql`${messages.statusReason} IS NOT DISTINCT FROM ${queued.statusReason}`
      : undefined,
  )

  const [blocked, { skip }] = await Promise.all([
    isBlocked(queued.to),
    getRecipientCheck(queued.workspaceId, queued.to, queued.topic ?? undefined, queued.stream, {
      requireActive: isBroadcastCopy,
    }),
  ])
  if (blocked) {
    await db.update(messages).set(getRejection("blocked")).where(where)
    return
  }

  if (skip) {
    await db
      .update(messages)
      .set({ status: "skipped", ...skip })
      .where(where)
    return
  }

  // A broadcast's copy clears its last error, so a run that stops before SES answers leaves it
  // with an attempt counted and no reason, which the sender reads as a send it cannot confirm.
  const { rowCount } = await db
    .update(messages)
    .set({
      attempts: sql`${messages.attempts} + 1`,
      ...(isBroadcastCopy && { statusReason: null }),
    })
    .where(where)
  if (!rowCount) return

  const [message] = await db
    .select({
      ...getTableColumns(messages),
      broadcast: { html: broadcasts.html, text: broadcasts.text },
    })
    .from(messages)
    .leftJoin(broadcasts, eq(messages.broadcastId, broadcasts.id))
    .where(eq(messages.id, id))
  return message
}

/**
 * Records that SES accepted the message, under the id SES gave it. The status moves to `sent`
 * only from `queued`: an SES event that found the message by its tags may already have moved it
 * further. A broadcast's copy that SES held while its broadcast was cancelled moves to `sent`
 * too, since it went out.
 */
export async function markMessageSent(id: string, sesMessageId: string) {
  const accepted = or(
    eq(messages.status, "queued"),
    and(eq(messages.status, "failed"), eq(messages.statusReason, CANCELLED_COPY_REASON)),
  )
  requireRow(
    await db
      .update(messages)
      .set({
        sesMessageId,
        sentAt: new Date(),
        status: sql`CASE WHEN ${accepted} THEN 'sent' ELSE ${messages.status} END`,
        statusReason: sql`CASE WHEN ${accepted} THEN NULL ELSE ${messages.statusReason} END`,
      })
      .where(eq(messages.id, id))
      .returning({ id: messages.id }),
  )
}

/**
 * Marks a queued message `failed` for good, with the reason a person reads. A message that left
 * the queue keeps its status, so a late failure never overwrites `sent`.
 */
export async function markMessageFailed(id: string, reason: string) {
  await db
    .update(messages)
    .set({ status: "failed", statusReason: reason })
    .where(and(eq(messages.id, id), eq(messages.status, "queued")))
}

/**
 * Keeps the message queued for another attempt, with the error the last one hit. Only a queued
 * message changes: one that SES already accepted, or that an SES event moved on, keeps its
 * reason.
 */
export async function recordMessageError(id: string, reason: string) {
  await db
    .update(messages)
    .set({ statusReason: reason })
    .where(and(eq(messages.id, id), eq(messages.status, "queued")))
}

interface ListMessagesOptions extends PageOptions {
  workspaceId: string
  /** A message id or an SES message id matches exactly. Anything else searches the recipient. */
  query?: string
  stream?: Stream
  statuses?: MessageStatus[]
  /** Only messages to this address, such as one contact's. */
  to?: string
  /** Only messages created at or after this time. */
  since?: Date
}

/** The filters a search adds: an exact id, or part of the recipient's address. */
function buildSearchFilter(query: string | undefined) {
  const term = query?.trim()
  if (!term) return

  return or(
    eq(messages.id, term),
    eq(messages.sesMessageId, term),
    like(messages.to, `%${escapeLikePattern(normalizeEmail(term))}%`),
  )
}

/**
 * The workspace's messages, newest first, one page at a time, with how many match across every
 * page. The bodies stay out: the log never shows them.
 */
export async function listMessages({
  workspaceId,
  query,
  stream,
  statuses,
  to,
  since,
  page,
  perPage,
}: ListMessagesOptions) {
  const where = and(
    eq(messages.workspaceId, workspaceId),
    buildSearchFilter(query),
    stream ? eq(messages.stream, stream) : undefined,
    statuses?.length ? inArray(messages.status, statuses) : undefined,
    to ? eq(messages.to, normalizeEmail(to)) : undefined,
    since ? gte(messages.createdAt, since) : undefined,
  )
  const { skip, take } = getPagination({ page, perPage })
  const [data, total] = await Promise.all([
    db
      .select(MESSAGE_SELECT)
      .from(messages)
      .where(where)
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(take)
      .offset(skip),
    db.$count(messages, where),
  ])

  return { data, total }
}

/**
 * A message of the workspace with its bodies and its events, oldest event first, or undefined.
 * An event's raw payload stays out: it repeats the recipient list and the headers.
 */
export async function findMessageWithEvents({ workspaceId, id }: WorkspaceRecordKey) {
  const [message] = await db
    .select({ ...MESSAGE_SELECT, html: messages.html, text: messages.text })
    .from(messages)
    .where(and(eq(messages.id, id), eq(messages.workspaceId, workspaceId)))
  if (!message) return

  const timeline = await db
    .select({
      id: events.id,
      type: events.type,
      bounceType: events.bounceType,
      subType: events.subType,
      occurredAt: events.occurredAt,
    })
    .from(events)
    .where(eq(events.messageId, id))
    .orderBy(events.occurredAt, events.id)
  return { ...message, events: timeline }
}
