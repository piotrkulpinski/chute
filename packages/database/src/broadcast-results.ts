import { randomUUID } from "node:crypto"
import type { DeliverabilityCounts } from "@chute/core/deliverability"
import {
  and,
  count,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notExists,
  or,
} from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import {
  DELIVERY_COUNTS,
  SENT_FILTER,
  countMatchingMessages,
  countMessagesWithEvent,
} from "./deliverability"
import { db, requireRow } from "./index"
import { broadcasts, contacts, events, messages, subscriptions } from "./schema"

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

const LATER_COPY = alias(messages, "later_copy")

/**
 * Whether the copy's contact left its topic by their own hand after the copy went out, and no
 * later copy for the topic reached them first, so one unsubscribe counts for one broadcast.
 */
const UNSUBSCRIBED = exists(
  db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.contactId, messages.contactId),
        eq(subscriptions.topicId, messages.topicId),
        eq(subscriptions.status, "unsubscribed"),
        inArray(subscriptions.source, ["one_click", "preferences"]),
        gte(subscriptions.changedAt, messages.sentAt),
        notExists(
          db
            .select({ id: LATER_COPY.id })
            .from(LATER_COPY)
            .where(
              and(
                eq(LATER_COPY.contactId, messages.contactId),
                eq(LATER_COPY.topicId, messages.topicId),
                gt(LATER_COPY.sentAt, messages.sentAt),
                lte(LATER_COPY.sentAt, subscriptions.changedAt),
              ),
            ),
        ),
      ),
    ),
)

/** A broadcast's results, counted from its copies and their events. */
export async function getBroadcastResults(broadcastId: string): Promise<BroadcastResults> {
  return requireRow(
    await db
      .select({
        recipients: count(),
        sent: countMatchingMessages(SENT_FILTER),
        delivered: DELIVERY_COUNTS.deliveries,
        bounced: DELIVERY_COUNTS.hardBounces,
        complained: DELIVERY_COUNTS.complaints,
        clicked: countMessagesWithEvent("click"),
        unsubscribed: countMatchingMessages(UNSUBSCRIBED),
        failed: countMatchingMessages(eq(messages.status, "failed")),
        queued: countMatchingMessages(eq(messages.status, "queued")),
      })
      .from(messages)
      .where(eq(messages.broadcastId, broadcastId)),
  )
}

/**
 * The counts the safety stop judges a broadcast by: its copies SES accepted since its
 * `safetyStopFrom`, or all of them before a person resumed it, and the deliveries, hard bounces
 * and complaints among them.
 */
export async function getBroadcastSafetyCounts(broadcastId: string): Promise<DeliverabilityCounts> {
  return requireRow(
    await db
      .select(DELIVERY_COUNTS)
      .from(messages)
      .innerJoin(broadcasts, eq(broadcasts.id, messages.broadcastId))
      .where(
        and(
          eq(messages.broadcastId, broadcastId),
          SENT_FILTER,
          isNotNull(messages.sentAt),
          or(isNull(broadcasts.safetyStopFrom), gte(messages.sentAt, broadcasts.safetyStopFrom)),
        ),
      ),
  )
}

/** The content links a broadcast's copies carry, in the order their tokens number them. */
export async function getBroadcastLinks(broadcastId: string) {
  const [broadcast] = await db
    .select({ links: broadcasts.links })
    .from(broadcasts)
    .where(eq(broadcasts.id, broadcastId))
  return broadcast?.links ?? []
}

/**
 * The copy and the URL a click token names, or undefined when the workspace holds no such copy or
 * the broadcast lists no such link, so the redirect never forwards to a URL a copy did not carry.
 */
export async function findBroadcastClick({ workspaceId, messageId, linkIndex }: ClickKey) {
  const [message] = await db
    .select({
      id: messages.id,
      stream: messages.stream,
      contactId: messages.contactId,
      broadcast: { links: broadcasts.links },
    })
    .from(messages)
    .innerJoin(broadcasts, eq(messages.broadcastId, broadcasts.id))
    .where(and(eq(messages.id, messageId), eq(messages.workspaceId, workspaceId)))
  const url = message?.broadcast.links[linkIndex]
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
  const { contactId } = message
  const event = {
    workspaceId,
    messageId: message.id,
    contactId,
    // A click has no id from outside, and every click is its own event.
    externalId: `click:${randomUUID()}`,
    type: "click" as const,
    stream: message.stream,
    payload: { url, linkIndex },
    occurredAt: now,
  }

  if (contactId === null) {
    await db.insert(events).values(event)
    return
  }

  await db.transaction(async transaction => {
    await transaction.insert(events).values(event)
    await transaction
      .update(contacts)
      .set({ lastClickedAt: now })
      .where(
        and(
          eq(contacts.id, contactId),
          or(isNull(contacts.lastClickedAt), lt(contacts.lastClickedAt, now)),
        ),
      )
  })
}
