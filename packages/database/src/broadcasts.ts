import {
  CANCELLABLE_BROADCAST_STATUSES,
  EDITABLE_BROADCAST_STATUSES,
  isBroadcastEditable,
  SEGMENT_HOLDING_BROADCAST_STATUSES,
} from "@chute/core/broadcasts"
import { findSafetyStopReason } from "@chute/core/deliverability"
import { getPagination } from "@underpin/utils"
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm"
import type { PgUpdateSetSource } from "drizzle-orm/pg-core"
import { getBroadcastSafetyCounts } from "./broadcast-results"
import type { BroadcastStatus } from "./enums"
import {
  db,
  requireRow,
  type DatabaseClient,
  type Transaction,
  type WorkspaceRecordKey,
} from "./index"
import { CANCELLED_COPY_REASON } from "./messages"
import type { PageOptions } from "./pagination"
import { broadcasts, contacts, messages, subscriptions, topics } from "./schema"
import { escapeLikePattern } from "./search"

/**
 * The queries for a workspace's broadcasts. Each move between statuses is one conditional
 * update, so two callers racing on one broadcast never both win: the loser learns the status it
 * found instead.
 */

/** What a draft holds besides its body. A null clears a field. */
interface BroadcastFields {
  subject?: string
  preheader?: string | null
  body?: string
  topicId?: string | null
  segmentId?: string | null
  warmupCap?: number | null
  scheduledAt?: Date | null
}

interface CreateBroadcastOptions extends BroadcastFields {
  workspaceId: string
  subject: string
  body: string
}

interface ListBroadcastsOptions extends PageOptions {
  workspaceId: string
  query?: string
  statuses?: BroadcastStatus[]
}

interface ApproveBroadcastOptions extends WorkspaceRecordKey {
  userId: string
  /**
   * The `updatedAt` of the version the person approved. A broadcast changed since answers
   * `changed`, so nobody approves content they did not see.
   */
  updatedAt: Date
}

/**
 * The answer of a move between statuses: the broadcast after it, or why it did not happen.
 * `status` names the status that refused the move.
 */
export type BroadcastMove<T> =
  | { broadcast: T }
  | { error: "not_found" }
  | { error: "status"; status: BroadcastStatus }
  | { error: "changed" }

const TOPIC_SELECT = {
  id: topics.id,
  key: topics.key,
  name: topics.name,
  kind: topics.kind,
  defaultSubscribed: topics.defaultSubscribed,
  deletedAt: topics.deletedAt,
}

/** The columns a broadcast is answered with, without its body, for a list. */
const BROADCAST_SUMMARY_SELECT = {
  id: broadcasts.id,
  subject: broadcasts.subject,
  preheader: broadcasts.preheader,
  status: broadcasts.status,
  scheduledAt: broadcasts.scheduledAt,
  warmupCap: broadcasts.warmupCap,
  segmentId: broadcasts.segmentId,
  approvedAt: broadcasts.approvedAt,
  approvedById: broadcasts.approvedById,
  cancelledAt: broadcasts.cancelledAt,
  statusReason: broadcasts.statusReason,
  recipientCount: broadcasts.recipientCount,
  startedAt: broadcasts.startedAt,
  sentAt: broadcasts.sentAt,
  createdAt: broadcasts.createdAt,
  updatedAt: broadcasts.updatedAt,
  workspaceId: broadcasts.workspaceId,
  topic: TOPIC_SELECT,
}

const BROADCAST_SELECT = { ...BROADCAST_SUMMARY_SELECT, body: broadcasts.body }

function selectBroadcasts(client: DatabaseClient) {
  return client
    .select(BROADCAST_SELECT)
    .from(broadcasts)
    .leftJoin(topics, eq(broadcasts.topicId, topics.id))
}

export async function createBroadcast(options: CreateBroadcastOptions) {
  return await db.transaction(async transaction => {
    const { id } = requireRow(
      await transaction.insert(broadcasts).values(options).returning({ id: broadcasts.id }),
    )
    return requireRow(await selectBroadcasts(transaction).where(eq(broadcasts.id, id)))
  })
}

/** A broadcast of the workspace with its body, or undefined. */
export async function findBroadcast(
  { workspaceId, id }: WorkspaceRecordKey,
  client: DatabaseClient = db,
) {
  const [broadcast] = await selectBroadcasts(client).where(
    and(eq(broadcasts.id, id), eq(broadcasts.workspaceId, workspaceId)),
  )
  return broadcast
}

/** The workspace's broadcasts, newest first, one page at a time, without their bodies. */
export async function listBroadcasts({
  workspaceId,
  query,
  statuses,
  page,
  perPage,
}: ListBroadcastsOptions) {
  const term = query?.trim()
  const pattern = term ? `%${escapeLikePattern(term)}%` : undefined
  const where = and(
    eq(broadcasts.workspaceId, workspaceId),
    pattern
      ? or(
          ilike(broadcasts.subject, pattern),
          inArray(
            broadcasts.topicId,
            db
              .select({ id: topics.id })
              .from(topics)
              .where(and(eq(topics.workspaceId, workspaceId), ilike(topics.name, pattern))),
          ),
        )
      : undefined,
    statuses?.length ? inArray(broadcasts.status, statuses) : undefined,
  )
  const { skip, take } = getPagination({ page, perPage })
  const [data, total] = await Promise.all([
    db
      .select(BROADCAST_SUMMARY_SELECT)
      .from(broadcasts)
      .leftJoin(topics, eq(broadcasts.topicId, topics.id))
      .where(where)
      .orderBy(desc(broadcasts.createdAt), desc(broadcasts.id))
      .limit(take)
      .offset(skip),
    db.$count(broadcasts, where),
  ])

  return { data, total }
}

/**
 * Applies `data` when the broadcast stands in one of `from` (and, given `updatedAt`, was not
 * changed since), and answers it after the move, or why the move did not happen.
 */
async function moveBroadcast(
  { workspaceId, id }: WorkspaceRecordKey,
  from: readonly BroadcastStatus[],
  data: PgUpdateSetSource<typeof broadcasts>,
  updatedAt?: Date,
  client: DatabaseClient = db,
): Promise<BroadcastMove<NonNullable<Awaited<ReturnType<typeof findBroadcast>>>>> {
  const { rowCount } = await client
    .update(broadcasts)
    .set(data)
    .where(
      and(
        eq(broadcasts.id, id),
        eq(broadcasts.workspaceId, workspaceId),
        inArray(broadcasts.status, from),
        updatedAt ? eq(broadcasts.updatedAt, updatedAt) : undefined,
      ),
    )

  const broadcast = await findBroadcast({ workspaceId, id }, client)
  if (!broadcast) return { error: "not_found" }
  if (rowCount) return { broadcast }
  if (!from.includes(broadcast.status)) return { error: "status", status: broadcast.status }

  return { error: "changed" }
}

/**
 * Changes a draft, or a broadcast awaiting approval, which moves back to `draft`: a person
 * approves only what was scheduled, so a change needs a new request. A call that changes no
 * field leaves the broadcast and its request as they are.
 */
export async function updateBroadcast(key: WorkspaceRecordKey, fields: BroadcastFields) {
  if (Object.values(fields).every(value => value === undefined)) {
    const broadcast = await findBroadcast(key)
    if (!broadcast) return { error: "not_found" as const }
    if (!isBroadcastEditable(broadcast.status)) {
      return { error: "status" as const, status: broadcast.status }
    }

    return { broadcast }
  }

  return await moveBroadcast(key, EDITABLE_BROADCAST_STATUSES, { ...fields, status: "draft" })
}

/**
 * Asks for approval: a draft moves to `awaiting_approval`, to send at `scheduledAt` or at once.
 * `notify` queues the approval notice in the same transaction, so a request never waits unseen.
 */
export async function scheduleBroadcast(
  key: WorkspaceRecordKey,
  scheduledAt: Date | null,
  notify: (transaction: Transaction, broadcastId: string) => Promise<unknown>,
) {
  return await db.transaction(async transaction => {
    const move = await moveBroadcast(
      key,
      ["draft"],
      { status: "awaiting_approval", scheduledAt },
      undefined,
      transaction,
    )
    if ("broadcast" in move) await notify(transaction, move.broadcast.id)

    return move
  })
}

/**
 * Approves a broadcast awaiting approval, in the version the person saw. It moves to
 * `scheduled` when its time is still ahead, and to `approved`, to send at once, otherwise.
 */
export async function approveBroadcast({ userId, updatedAt, ...key }: ApproveBroadcastOptions) {
  const current = await findBroadcast(key)
  if (!current) return { error: "not_found" as const }

  const now = new Date()
  const isLater = current.scheduledAt !== null && current.scheduledAt > now

  return await moveBroadcast(
    key,
    ["awaiting_approval"],
    { status: isLater ? "scheduled" : "approved", approvedAt: now, approvedById: userId },
    updatedAt,
  )
}

/**
 * Cancels a broadcast that has not started sending, or one that is paused. The copies a paused
 * one still had queued fail with the reason, in the same transaction, so none goes out later.
 */
export async function cancelBroadcast(key: WorkspaceRecordKey) {
  return await db.transaction(async transaction => {
    // Cancelling a large list fails every queued copy in one update.
    await transaction.execute(sql`SET LOCAL transaction_timeout = '2min'`)
    const move = await moveBroadcast(
      key,
      CANCELLABLE_BROADCAST_STATUSES,
      { status: "cancelled", cancelledAt: new Date(), statusReason: null },
      undefined,
      transaction,
    )
    if ("broadcast" in move) {
      await transaction
        .update(messages)
        .set({ status: "failed", statusReason: CANCELLED_COPY_REASON })
        .where(and(eq(messages.broadcastId, key.id), eq(messages.status, "queued")))
    }

    return move
  })
}

/**
 * Stops a sending broadcast, or, given `from`, one the sender could not start. Its queued copies
 * stay queued, and it sends again only when a person resumes it. `reason` says why, for a person
 * to read.
 */
export async function pauseBroadcast(
  key: WorkspaceRecordKey,
  reason: string,
  from: readonly BroadcastStatus[] = ["sending"],
) {
  return await moveBroadcast(key, from, { status: "paused", statusReason: reason })
}

/**
 * Resumes a paused broadcast: back to `sending` when its recipients are frozen, and back to
 * `approved` when it paused before that, so the sender freezes them first. When its rates are
 * past the safety stop's lines, the person who resumes accepts them, and the stop then counts
 * only the copies sent from now. Otherwise the count goes on, so a pause for another reason never
 * resets the copies the stop has seen.
 */
export async function resumeBroadcast(key: WorkspaceRecordKey) {
  const current = await findBroadcast(key)
  if (!current) return { error: "not_found" as const }

  const isStopped = findSafetyStopReason(await getBroadcastSafetyCounts(current.id)) !== undefined

  return await moveBroadcast(
    key,
    ["paused"],
    {
      status: current.startedAt === null ? "approved" : "sending",
      statusReason: null,
      ...(isStopped && { safetyStopFrom: new Date() }),
    },
    current.updatedAt,
  )
}

/**
 * How many active contacts are subscribed to the topic. A marketing topic is opt-in, so only a
 * subscription row counts. The send still checks each address, so this is the most it reaches.
 */
export async function countTopicSubscribers(workspaceId: string, topicId: string) {
  return await db.$count(
    subscriptions,
    and(
      eq(subscriptions.workspaceId, workspaceId),
      eq(subscriptions.topicId, topicId),
      eq(subscriptions.status, "subscribed"),
      inArray(
        subscriptions.contactId,
        db.select({ id: contacts.id }).from(contacts).where(eq(contacts.status, "active")),
      ),
    ),
  )
}

/**
 * The broadcasts that hold the segment: those that name it, from the request for approval until
 * they end. Its conditions, sort and limit must not change under them.
 */
export async function listSegmentHoldingBroadcasts(workspaceId: string, segmentId: string) {
  return await db
    .select({ id: broadcasts.id, subject: broadcasts.subject, status: broadcasts.status })
    .from(broadcasts)
    .where(
      and(
        eq(broadcasts.workspaceId, workspaceId),
        eq(broadcasts.segmentId, segmentId),
        inArray(broadcasts.status, SEGMENT_HOLDING_BROADCAST_STATUSES),
      ),
    )
}

interface ExtendBroadcastOptions extends WorkspaceRecordKey {
  userId: string
  /** The new cap, above the recipients the broadcast already reached. */
  warmupCap: number
}

/**
 * Extends a sent broadcast to its next warm-up cohort: a larger cap, approved by the person who
 * asks for it. It moves back to `approved`, and the sender adds only contacts that hold no copy,
 * so nobody gets the broadcast twice.
 */
export async function extendBroadcast({ userId, warmupCap, ...key }: ExtendBroadcastOptions) {
  return await moveBroadcast(key, ["sent"], {
    status: "approved",
    warmupCap,
    approvedAt: new Date(),
    approvedById: userId,
    scheduledAt: null,
    sentAt: null,
  })
}
