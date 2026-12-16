import { isSubscribed } from "@chute/core/topics"
import { chunk, MINUTE_MS } from "@underpin/utils"
import {
  and,
  count,
  eq,
  exists,
  gt,
  isNotNull,
  isNull,
  lt,
  lte,
  notExists,
  or,
  sql,
} from "drizzle-orm"
import { getMatchedEmails } from "./blocks"
import { db } from "./index"
import { broadcasts, contacts, messages, subscriptions, suppressions } from "./schema"
import { matchesAnyText } from "./search"
import { getSegmentOrderSql } from "./segments"

/**
 * The queries behind a broadcast's send: who it reaches, the frozen list of one message per
 * recipient, and the order the sender takes those messages in. A recipient's message carries
 * the dedupe key `broadcast:<broadcast id>:<contact id>`, so freezing twice, or resuming after a
 * crash, never stores a second copy for anyone.
 */

/** Why a contact the topic or the segment selects gets no copy. */
export type RecipientExclusion = "notActive" | "notSubscribed" | "suppressed" | "blocked"

/** One frozen recipient. */
export interface BroadcastRecipient {
  contactId: string
  email: string
}

interface BroadcastAudienceOptions {
  workspaceId: string
  /** The broadcast being planned. A contact that already holds a copy of it is left out. */
  broadcastId: string
  topic: { id: string; defaultSubscribed: boolean }
  /**
   * The contacts of the broadcast's segment, in the segment's order and up to its limit. Without
   * a segment the audience is every contact subscribed to the topic, newest signups first.
   */
  segmentContactIds?: readonly string[]
  /**
   * The most recipients the broadcast reaches in all, the first in the audience's order. Copies
   * an earlier cohort of the same broadcast froze count toward it.
   */
  warmupCap: number | null
}

/** Who a broadcast reaches, and how many of its audience it leaves out and why. */
export interface BroadcastRecipientPlan {
  /** How many contacts the topic or the segment selected. */
  audience: number
  /** How many of them already hold a copy of the broadcast, from an earlier cohort. */
  previous: number
  excluded: Record<RecipientExclusion, number>
  /** How many sendable contacts the warm-up cap left for a later send. */
  capped: number
  recipients: BroadcastRecipient[]
}

interface FreezeBroadcastOptions {
  workspaceId: string
  id: string
  from: string
  replyTo: string | null
  subject: string
  topicId: string
  /**
   * The copy every recipient gets, with `{{unsubscribe_url}}` and a click placeholder per link
   * for each to fill.
   */
  html: string
  text: string
  /** The content links the placeholders number, the ones earlier cohorts listed first. */
  links: readonly string[]
  recipients: readonly BroadcastRecipient[]
  now?: Date
}

/**
 * The most attempts one copy gets: the first and six retries, a minute apart and doubling, about
 * an hour in all, like a transactional send.
 */
export const BROADCAST_MESSAGE_MAX_ATTEMPTS = 7

/** The wait before the first retry. Each later one doubles. */
const RETRY_DELAY_MS = MINUTE_MS

/** How long a claimed copy may wait for SES before the sender counts its run as crashed. */
export const BROADCAST_STALE_ATTEMPT_MS = 5 * MINUTE_MS

/** What a copy that SES may or may not have taken records. It is never sent again. */
export const UNCONFIRMED_SEND_REASON =
  "The send stopped before SES answered. It was not sent again, so the reader never gets two copies."

// The blocks are read in chunks, so one query never carries tens of thousands of addresses.
const BLOCK_CHUNK_SIZE = 1000

// Rows per insert, well under Postgres's limit of 65,535 bound values in one statement.
const INSERT_CHUNK_SIZE = 1000

/** The dedupe key of a recipient's copy of a broadcast. */
export function getBroadcastDedupeKey(broadcastId: string, contactId: string) {
  return `broadcast:${broadcastId}:${contactId}`
}

/** The contacts the audience holds, with what the send checks of each, in the audience's order. */
async function listAudience({
  workspaceId,
  broadcastId,
  topic,
  segmentContactIds,
}: BroadcastAudienceOptions) {
  const scope = segmentContactIds
    ? matchesAnyText(contacts.id, segmentContactIds)
    : eq(subscriptions.status, "subscribed")

  const rows = await db
    .select({
      id: contacts.id,
      email: contacts.email,
      status: contacts.status,
      subscription: subscriptions.status,
      suppressed: exists(
        db
          .select({ id: suppressions.id })
          .from(suppressions)
          .where(
            and(
              eq(suppressions.email, contacts.email),
              or(eq(suppressions.workspaceId, workspaceId), isNull(suppressions.workspaceId)),
            ),
          ),
      ).mapWith(Boolean),
      frozen: exists(
        db
          .select({ id: messages.id })
          .from(messages)
          .where(and(eq(messages.broadcastId, broadcastId), eq(messages.contactId, contacts.id))),
      ).mapWith(Boolean),
    })
    .from(contacts)
    .leftJoin(
      subscriptions,
      and(eq(subscriptions.contactId, contacts.id), eq(subscriptions.topicId, topic.id)),
    )
    .where(and(eq(contacts.workspaceId, workspaceId), scope))
    .orderBy(getSegmentOrderSql(null))

  if (!segmentContactIds) return rows

  const order = new Map(segmentContactIds.map((id, index) => [id, index]))
  return rows.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
}

/** The addresses among these that a block covers, read in chunks. */
async function getBlockedEmails(emails: readonly string[]) {
  const blocked = new Set<string>()

  for (const batch of chunk(emails, BLOCK_CHUNK_SIZE)) {
    for (const email of await getMatchedEmails("block", batch)) blocked.add(email)
  }

  return blocked
}

function findExclusion(
  row: Awaited<ReturnType<typeof listAudience>>[number],
  defaultSubscribed: boolean,
  blocked: ReadonlySet<string>,
): RecipientExclusion | undefined {
  if (row.status !== "active") return "notActive"

  const subscribed = isSubscribed({
    defaultSubscribed,
    status: row.subscription ?? undefined,
    contactStatus: row.status,
  })
  if (!subscribed) return "notSubscribed"
  if (row.suppressed) return "suppressed"
  if (blocked.has(row.email)) return "blocked"
  return
}

/**
 * Who a broadcast reaches now: its audience, less every contact that already holds a copy, is
 * not `active`, not subscribed to the topic, suppressed in the workspace or account-wide, or
 * blocked, then as many of the rest as `warmupCap` leaves room for after the copies stored
 * before. The sender checks each copy again before it goes out, since a contact can unsubscribe
 * while the send runs.
 */
export async function planBroadcastRecipients(
  options: BroadcastAudienceOptions,
): Promise<BroadcastRecipientPlan> {
  const [allRows, stored] = await Promise.all([
    listAudience(options),
    db.$count(messages, eq(messages.broadcastId, options.broadcastId)),
  ])
  const rows = allRows.filter(row => !row.frozen)
  const blocked = await getBlockedEmails(rows.map(row => row.email))
  const excluded: Record<RecipientExclusion, number> = {
    notActive: 0,
    notSubscribed: 0,
    suppressed: 0,
    blocked: 0,
  }
  const sendable: BroadcastRecipient[] = []

  for (const row of rows) {
    const exclusion = findExclusion(row, options.topic.defaultSubscribed, blocked)
    if (exclusion) excluded[exclusion] += 1
    else sendable.push({ contactId: row.id, email: row.email })
  }

  const room =
    options.warmupCap === null ? sendable.length : Math.max(0, options.warmupCap - stored)
  const recipients = sendable.slice(0, room)

  return {
    audience: allRows.length,
    previous: allRows.length - rows.length,
    excluded,
    capped: sendable.length - recipients.length,
    recipients,
  }
}

function buildDueBroadcastFilter(now: Date) {
  return or(
    eq(broadcasts.status, "approved"),
    and(eq(broadcasts.status, "scheduled"), lte(broadcasts.scheduledAt, now)),
  )
}

/** The sender's tick freezes approved broadcasts and those whose scheduled time has come. */
export async function listDueBroadcasts(now = new Date()) {
  return await db
    .select({ id: broadcasts.id, workspaceId: broadcasts.workspaceId })
    .from(broadcasts)
    .where(buildDueBroadcastFilter(now))
    .orderBy(broadcasts.scheduledAt, broadcasts.createdAt)
}

/** The broadcasts whose copies are going out. */
export async function listSendingBroadcasts() {
  return await db
    .select({ id: broadcasts.id, workspaceId: broadcasts.workspaceId })
    .from(broadcasts)
    .where(eq(broadcasts.status, "sending"))
}

/**
 * Freezes a due broadcast: moves it to `sending` with its rendered copy and stores one queued
 * message per recipient, in one transaction. A broadcast extended to a later cohort adds the new
 * recipients beside the copies it already holds. Answers false when the broadcast was not due any
 * more, such as when another tick froze it first or a person cancelled it.
 */
export async function freezeBroadcast({
  workspaceId,
  id,
  from,
  replyTo,
  subject,
  topicId,
  html,
  text,
  links,
  recipients,
  now = new Date(),
}: FreezeBroadcastOptions) {
  return await db.transaction(async transaction => {
    // A large list inserts tens of thousands of copies in this transaction.
    await transaction.execute(sql`SET LOCAL transaction_timeout = '5min'`)
    const { rowCount } = await transaction
      .update(broadcasts)
      .set({
        status: "sending",
        statusReason: null,
        html,
        text,
        links: [...links],
        startedAt: sql`coalesce(${broadcasts.startedAt}, ${now})`,
      })
      .where(
        and(
          eq(broadcasts.id, id),
          eq(broadcasts.workspaceId, workspaceId),
          buildDueBroadcastFilter(now),
        ),
      )
    if (!rowCount) return false

    for (const batch of chunk(recipients, INSERT_CHUNK_SIZE)) {
      await transaction
        .insert(messages)
        .values(
          batch.map(recipient => ({
            workspaceId,
            stream: "marketing" as const,
            to: recipient.email,
            from,
            replyTo,
            subject,
            dedupeKey: getBroadcastDedupeKey(id, recipient.contactId),
            contactId: recipient.contactId,
            topicId,
            broadcastId: id,
          })),
        )
        .onConflictDoNothing({ target: [messages.workspaceId, messages.dedupeKey] })
    }

    // An extension counts all cohorts, including earlier copies that could not be sent.
    await transaction
      .update(broadcasts)
      .set({
        recipientCount: transaction.$count(messages, eq(messages.broadcastId, id)),
      })
      .where(eq(broadcasts.id, id))
    return true
  })
}

/** The wait before a copy's next attempt, after `attempts` tries: a minute, doubling. */
export function getBroadcastRetryDelay(attempts: number) {
  return RETRY_DELAY_MS * 2 ** Math.max(0, attempts - 1)
}

function buildQueuedCopiesFilter(broadcastId: string) {
  return and(eq(messages.broadcastId, broadcastId), eq(messages.status, "queued"))
}

const RETRY_AT = sql`${messages.updatedAt} +
    (${RETRY_DELAY_MS} * power(2, ${messages.attempts} - 1)) * interval '1 millisecond'`

/**
 * The next queued copies of a broadcast whose attempt is due: those never tried, and those whose
 * last attempt hit an error worth retrying and waited out its delay. A copy claimed by a run
 * that is still waiting for SES has no error recorded, so it is never taken twice.
 */
export async function listDueBroadcastMessageIds(
  broadcastId: string,
  limit: number,
  now = new Date(),
) {
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        buildQueuedCopiesFilter(broadcastId),
        or(eq(messages.attempts, 0), and(isNotNull(messages.statusReason), lte(RETRY_AT, now))),
      ),
    )
    .orderBy(messages.attempts, messages.id)
    .limit(limit)
  return rows.map(row => row.id)
}

/** When the next of the broadcast's copies that wait for a retry is due, or undefined for none. */
export async function findNextBroadcastRetryAt(broadcastId: string) {
  const [row] = await db
    .select({ dueAt: sql`min(${RETRY_AT})`.mapWith(messages.updatedAt) })
    .from(messages)
    .where(
      and(
        buildQueuedCopiesFilter(broadcastId),
        gt(messages.attempts, 0),
        isNotNull(messages.statusReason),
      ),
    )
  return row?.dueAt ?? undefined
}

/**
 * Fails every copy of the broadcast whose run claimed it and stopped before SES answered: it is
 * still queued, with an attempt counted and no error recorded, and older than the longest wait
 * for SES. SES may have taken it, so it is never sent again.
 */
export async function failStaleBroadcastAttempts(broadcastId: string, now = new Date()) {
  const { rowCount } = await db
    .update(messages)
    .set({ status: "failed", statusReason: UNCONFIRMED_SEND_REASON })
    .where(
      and(
        buildQueuedCopiesFilter(broadcastId),
        gt(messages.attempts, 0),
        isNull(messages.statusReason),
        lt(messages.updatedAt, new Date(now.getTime() - BROADCAST_STALE_ATTEMPT_MS)),
      ),
    )
  return rowCount ?? 0
}

/**
 * Hands a claimed copy back to the queue without spending its attempt, with the reason it went
 * back. A copy on its first attempt is due again at once, so a resumed send takes it first.
 */
export async function releaseBroadcastMessage(id: string, reason: string) {
  await db
    .update(messages)
    .set({ attempts: sql`${messages.attempts} - 1`, statusReason: reason })
    .where(and(eq(messages.id, id), eq(messages.status, "queued"), gt(messages.attempts, 0)))
}

/**
 * Marks a sending broadcast `sent` once none of its copies is queued. Answers whether it did.
 * The check and the move are one statement, so a copy queued in between keeps it sending.
 */
export async function finishBroadcast(broadcastId: string, now = new Date()) {
  const { rowCount } = await db
    .update(broadcasts)
    .set({ status: "sent", sentAt: now, updatedAt: now })
    .where(
      and(
        eq(broadcasts.id, broadcastId),
        eq(broadcasts.status, "sending"),
        notExists(
          db.select({ id: messages.id }).from(messages).where(buildQueuedCopiesFilter(broadcastId)),
        ),
      ),
    )
  return rowCount === 1
}

/** How many of a broadcast's copies stand in each status. */
export async function countBroadcastMessages(broadcastId: string) {
  const rows = await db
    .select({ status: messages.status, total: count() })
    .from(messages)
    .where(eq(messages.broadcastId, broadcastId))
    .groupBy(messages.status)

  return Object.fromEntries(rows.map(row => [row.status, row.total]))
}
