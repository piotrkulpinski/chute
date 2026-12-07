import { randomUUID } from "node:crypto"
import type { DeliverabilityCounts } from "@chute/core/deliverability"
import { Prisma } from "./generated/client/client"
import { db } from "./index"

/**
 * What a broadcast's copies came to: the counts its page, the API and the safety stop read, and
 * the clicks its redirect records. Each count but `clicked` and `unsubscribed` counts copies, and
 * a broadcast holds one copy per contact, so every figure is also a count of contacts.
 */

/** A broadcast's results. */
export interface BroadcastResults {
  /** Copies frozen, one per recipient. */
  recipients: number
  /** Copies SES accepted. */
  sent: number
  /** Copies with a delivery event. */
  delivered: number
  /** Copies with a permanent bounce. A transient bounce may still deliver, so it is left out. */
  bounced: number
  complained: number
  /** Recipients who clicked at least one link of their copy. */
  clicked: number
  /**
   * Recipients who left the broadcast's topic, by its unsubscribe link or their preferences
   * page, after this copy reached them and before a later copy for the topic did.
   */
  unsubscribed: number
  /** Copies SES refused, or that could not go out. */
  failed: number
  /** Copies still waiting for an attempt. */
  queued: number
}

/** A link of a broadcast's copy, as its click token names it. */
interface ClickKey {
  workspaceId: string
  messageId: string
  /** The link's number in the broadcast's `links`. */
  linkIndex: number
}

interface ResultsRow {
  recipients: bigint
  sent: bigint
  delivered: bigint
  bounced: bigint
  complained: bigint
  clicked: bigint
  unsubscribed: bigint
  failed: bigint
  queued: bigint
}

interface SafetyRow {
  sends: bigint
  deliveries: bigint
  hardBounces: bigint
  complaints: bigint
}

const SENT_STATUSES = Prisma.sql`('sent', 'delivered', 'bounced', 'complained')`

/** Whether a copy, as `"Message"`, has an event of this type. */
function hasEventSql(condition: Prisma.Sql) {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "Event" WHERE "Event"."messageId" = "Message"."id" AND ${condition}
  )`
}

const DELIVERED = hasEventSql(Prisma.sql`"Event"."type" = 'delivery'`)
const BOUNCED = hasEventSql(
  Prisma.sql`"Event"."type" = 'bounce' AND "Event"."bounceType" = 'permanent'`,
)
const COMPLAINED = hasEventSql(Prisma.sql`"Event"."type" = 'complaint'`)
const CLICKED = hasEventSql(Prisma.sql`"Event"."type" = 'click'`)

/**
 * Whether the copy's contact left its topic by their own hand after the copy went out, and no
 * later copy for the topic reached them first, so one unsubscribe counts for one broadcast.
 */
const UNSUBSCRIBED = Prisma.sql`EXISTS (
  SELECT 1 FROM "Subscription"
  WHERE "Subscription"."contactId" = "Message"."contactId"
    AND "Subscription"."topicId" = "Message"."topicId"
    AND "Subscription"."status" = 'unsubscribed'
    AND "Subscription"."source" IN ('one_click', 'preferences')
    AND "Subscription"."changedAt" >= "Message"."sentAt"
    AND NOT EXISTS (
      SELECT 1 FROM "Message" AS "Later"
      WHERE "Later"."contactId" = "Message"."contactId"
        AND "Later"."topicId" = "Message"."topicId"
        AND "Later"."sentAt" > "Message"."sentAt"
        AND "Later"."sentAt" <= "Subscription"."changedAt"
    )
)`

/** A broadcast's results, counted from its copies and their events. */
export async function getBroadcastResults(broadcastId: string): Promise<BroadcastResults> {
  const [row] = await db.$queryRaw<ResultsRow[]>`
    SELECT
      count(*) AS recipients,
      count(*) FILTER (WHERE "status" IN ${SENT_STATUSES}) AS sent,
      count(*) FILTER (WHERE ${DELIVERED}) AS delivered,
      count(*) FILTER (WHERE ${BOUNCED}) AS bounced,
      count(*) FILTER (WHERE ${COMPLAINED}) AS complained,
      count(*) FILTER (WHERE ${CLICKED}) AS clicked,
      count(*) FILTER (WHERE "sentAt" IS NOT NULL AND ${UNSUBSCRIBED}) AS unsubscribed,
      count(*) FILTER (WHERE "status" = 'failed') AS failed,
      count(*) FILTER (WHERE "status" = 'queued') AS queued
    FROM "Message"
    WHERE "broadcastId" = ${broadcastId}`

  return {
    recipients: Number(row?.recipients ?? 0),
    sent: Number(row?.sent ?? 0),
    delivered: Number(row?.delivered ?? 0),
    bounced: Number(row?.bounced ?? 0),
    complained: Number(row?.complained ?? 0),
    clicked: Number(row?.clicked ?? 0),
    unsubscribed: Number(row?.unsubscribed ?? 0),
    failed: Number(row?.failed ?? 0),
    queued: Number(row?.queued ?? 0),
  }
}

/**
 * The counts the safety stop judges a broadcast by: its copies SES accepted since its
 * `safetyStopFrom`, or all of them before a person resumed it, and the deliveries, hard bounces
 * and complaints among them.
 */
export async function getBroadcastSafetyCounts(broadcastId: string): Promise<DeliverabilityCounts> {
  const [row] = await db.$queryRaw<SafetyRow[]>`
    SELECT
      count(*) AS sends,
      count(*) FILTER (WHERE ${DELIVERED}) AS deliveries,
      count(*) FILTER (WHERE ${BOUNCED}) AS "hardBounces",
      count(*) FILTER (WHERE ${COMPLAINED}) AS complaints
    FROM "Message"
    WHERE "broadcastId" = ${broadcastId} AND "status" IN ${SENT_STATUSES}
      AND "sentAt" >= COALESCE(
        (SELECT "safetyStopFrom" FROM "Broadcast" WHERE "id" = ${broadcastId}),
        '-infinity'::timestamp
      )`

  return {
    sends: Number(row?.sends ?? 0),
    deliveries: Number(row?.deliveries ?? 0),
    hardBounces: Number(row?.hardBounces ?? 0),
    complaints: Number(row?.complaints ?? 0),
  }
}

/** The content links a broadcast's copies carry, in the order their tokens number them. */
export async function getBroadcastLinks(broadcastId: string) {
  const broadcast = await db.broadcast.findUnique({
    where: { id: broadcastId },
    select: { links: true },
  })

  return broadcast?.links ?? []
}

/**
 * The copy and the URL a click token names, or undefined when the workspace holds no such copy or
 * the broadcast lists no such link, so the redirect never forwards to a URL a copy did not carry.
 */
export async function findBroadcastClick({ workspaceId, messageId, linkIndex }: ClickKey) {
  const message = await db.message.findFirst({
    where: { id: messageId, workspaceId, broadcastId: { not: null } },
    select: { id: true, stream: true, contactId: true, broadcast: { select: { links: true } } },
  })
  const url = message?.broadcast?.links[linkIndex]
  if (!message || url === undefined) return

  return { workspaceId, linkIndex, url, message }
}

/** A click a token named, as `findBroadcastClick` answers it. */
type BroadcastClick = NonNullable<Awaited<ReturnType<typeof findBroadcastClick>>>

/**
 * Records a click a token named: a click event on the copy and its contact, and the contact's
 * last click. Every click is stored, and the results count each recipient once.
 */
export async function recordBroadcastClick(
  { workspaceId, linkIndex, url, message }: BroadcastClick,
  now = new Date(),
) {
  const event = db.event.create({
    data: {
      workspaceId,
      messageId: message.id,
      contactId: message.contactId,
      // A click has no id from outside, and every click is its own event.
      externalId: `click:${randomUUID()}`,
      type: "click",
      stream: message.stream,
      payload: { url, linkIndex },
      occurredAt: now,
    },
  })

  if (message.contactId === null) {
    await event
    return
  }

  await db.$transaction([
    event,
    db.contact.updateMany({
      where: {
        id: message.contactId,
        OR: [{ lastClickedAt: null }, { lastClickedAt: { lt: now } }],
      },
      data: { lastClickedAt: now },
    }),
  ])
}
