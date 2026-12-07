import { isSubscribed } from "@chute/core/topics"
import { MINUTE_MS } from "@underpin/utils"
import { getMatchedEmails } from "./blocks"
import { Prisma } from "./generated/client/client"
import { db } from "./index"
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

interface AudienceRow {
  id: string
  email: string
  status: string
  subscription: "subscribed" | "unsubscribed" | null
  suppressed: boolean
  frozen: boolean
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

// A freeze of a large list inserts tens of thousands of rows in one transaction.
const FREEZE_TIMEOUT_MS = 5 * MINUTE_MS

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
    ? Prisma.sql`"Contact"."id" = ANY(${[...segmentContactIds]})`
    : Prisma.sql`EXISTS (
        SELECT 1 FROM "Subscription" WHERE "Subscription"."contactId" = "Contact"."id"
        AND "Subscription"."topicId" = ${topic.id} AND "Subscription"."status" = 'subscribed'
      )`

  const rows = await db.$queryRaw<AudienceRow[]>`
    SELECT "Contact"."id", "Contact"."email", "Contact"."status"::text AS status,
      (SELECT "Subscription"."status"::text FROM "Subscription"
        WHERE "Subscription"."contactId" = "Contact"."id" AND "Subscription"."topicId" = ${topic.id}
      ) AS subscription,
      EXISTS (
        SELECT 1 FROM "Suppression" WHERE "Suppression"."email" = "Contact"."email"
        AND ("Suppression"."workspaceId" = ${workspaceId} OR "Suppression"."workspaceId" IS NULL)
      ) AS suppressed,
      EXISTS (
        SELECT 1 FROM "Message" WHERE "Message"."broadcastId" = ${broadcastId}
        AND "Message"."contactId" = "Contact"."id"
      ) AS frozen
    FROM "Contact"
    WHERE "Contact"."workspaceId" = ${workspaceId} AND ${scope}
    ORDER BY ${getSegmentOrderSql(null)}`

  if (!segmentContactIds) return rows

  const order = new Map(segmentContactIds.map((id, index) => [id, index]))
  return rows.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
}

/** The addresses among these that a block covers, read in chunks. */
async function getBlockedEmails(emails: readonly string[]) {
  const blocked = new Set<string>()

  for (let index = 0; index < emails.length; index += BLOCK_CHUNK_SIZE) {
    const chunk = emails.slice(index, index + BLOCK_CHUNK_SIZE)
    for (const email of await getMatchedEmails("block", chunk)) blocked.add(email)
  }

  return blocked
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
    db.message.count({ where: { broadcastId: options.broadcastId } }),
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

function findExclusion(
  row: AudienceRow,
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
}

/**
 * The broadcasts due to start: approved to send at once, or scheduled for a time that came. The
 * sender's tick freezes each one.
 */
export async function listDueBroadcasts(now = new Date()) {
  return await db.broadcast.findMany({
    where: {
      OR: [{ status: "approved" }, { status: "scheduled", scheduledAt: { lte: now } }],
    },
    select: { id: true, workspaceId: true },
    orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }],
  })
}

/** The broadcasts whose copies are going out. */
export async function listSendingBroadcasts() {
  return await db.broadcast.findMany({
    where: { status: "sending" },
    select: { id: true, workspaceId: true },
  })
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
  return await db.$transaction(
    async transaction => {
      const { count } = await transaction.broadcast.updateMany({
        where: {
          id,
          workspaceId,
          OR: [{ status: "approved" }, { status: "scheduled", scheduledAt: { lte: now } }],
        },
        data: { status: "sending", statusReason: null, html, text, links: [...links] },
      })
      if (count === 0) return false

      for (let index = 0; index < recipients.length; index += INSERT_CHUNK_SIZE) {
        await transaction.message.createMany({
          data: recipients.slice(index, index + INSERT_CHUNK_SIZE).map(recipient => ({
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
          skipDuplicates: true,
        })
      }

      // A later cohort keeps the first start, and the count covers every cohort.
      await transaction.$executeRaw`
        UPDATE "Broadcast" SET "startedAt" = COALESCE("startedAt", ${now}),
          "recipientCount" = (SELECT count(*) FROM "Message" WHERE "broadcastId" = ${id})
        WHERE "id" = ${id}`

      return true
    },
    { timeout: FREEZE_TIMEOUT_MS },
  )
}

/** The wait before a copy's next attempt, after `attempts` tries: a minute, doubling. */
export function getBroadcastRetryDelay(attempts: number) {
  return RETRY_DELAY_MS * 2 ** Math.max(0, attempts - 1)
}

/** The SQL condition a queued copy meets once its next attempt is due. */
function getDueSql(now: Date) {
  return Prisma.sql`("attempts" = 0 OR ("statusReason" IS NOT NULL AND "updatedAt" +
    (${RETRY_DELAY_MS} * power(2, "attempts" - 1)) * interval '1 millisecond' <= ${now}))`
}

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
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Message"
    WHERE "broadcastId" = ${broadcastId} AND "status" = 'queued' AND ${getDueSql(now)}
    ORDER BY "attempts", "id"
    LIMIT ${limit}`

  return rows.map(row => row.id)
}

/** When the next of the broadcast's copies that wait for a retry is due, or undefined for none. */
export async function findNextBroadcastRetryAt(broadcastId: string) {
  const [row] = await db.$queryRaw<{ dueAt: Date | null }[]>`
    SELECT min("updatedAt" + (${RETRY_DELAY_MS} * power(2, "attempts" - 1)) * interval '1 millisecond')
      AS "dueAt"
    FROM "Message"
    WHERE "broadcastId" = ${broadcastId} AND "status" = 'queued' AND "attempts" > 0
      AND "statusReason" IS NOT NULL`

  return row?.dueAt ?? undefined
}

/**
 * Fails every copy of the broadcast whose run claimed it and stopped before SES answered: it is
 * still queued, with an attempt counted and no error recorded, and older than the longest wait
 * for SES. SES may have taken it, so it is never sent again.
 */
export async function failStaleBroadcastAttempts(broadcastId: string, now = new Date()) {
  const { count } = await db.message.updateMany({
    where: {
      broadcastId,
      status: "queued",
      attempts: { gt: 0 },
      statusReason: null,
      updatedAt: { lt: new Date(now.getTime() - BROADCAST_STALE_ATTEMPT_MS) },
    },
    data: { status: "failed", statusReason: UNCONFIRMED_SEND_REASON },
  })

  return count
}

/**
 * Hands a claimed copy back to the queue without spending its attempt, with the reason it went
 * back. A copy on its first attempt is due again at once, so a resumed send takes it first.
 */
export async function releaseBroadcastMessage(id: string, reason: string) {
  await db.message.updateMany({
    where: { id, status: "queued", attempts: { gt: 0 } },
    data: { attempts: { decrement: 1 }, statusReason: reason },
  })
}

/**
 * Marks a sending broadcast `sent` once none of its copies is queued. Answers whether it did.
 * The check and the move are one statement, so a copy queued in between keeps it sending.
 */
export async function finishBroadcast(broadcastId: string, now = new Date()) {
  const count = await db.$executeRaw`
    UPDATE "Broadcast" SET "status" = 'sent', "sentAt" = ${now}, "updatedAt" = ${now}
    WHERE "id" = ${broadcastId} AND "status" = 'sending' AND NOT EXISTS (
      SELECT 1 FROM "Message" WHERE "broadcastId" = ${broadcastId} AND "status" = 'queued'
    )`

  return count > 0
}

/** How many of a broadcast's copies stand in each status. */
export async function countBroadcastMessages(broadcastId: string) {
  const rows = await db.message.groupBy({
    by: ["status"],
    where: { broadcastId },
    _count: { _all: true },
  })

  return Object.fromEntries(rows.map(row => [row.status, row._count._all]))
}
