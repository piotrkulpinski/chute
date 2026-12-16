import {
  CANCELLABLE_BROADCAST_STATUSES,
  EDITABLE_BROADCAST_STATUSES,
  isBroadcastEditable,
  SEGMENT_HOLDING_BROADCAST_STATUSES,
} from "@chute/core/broadcasts"
import { findSafetyStopReason } from "@chute/core/deliverability"
import { getPagination, MINUTE_MS } from "@underpin/utils"
import { getBroadcastSafetyCounts } from "./broadcast-results"
import type { Prisma } from "./generated/client/client"
import type { BroadcastStatus } from "./generated/client/enums"
import { db, type Transaction, type WorkspaceRecordKey } from "./index"
import { CANCELLED_COPY_REASON } from "./messages"
import type { PageOptions } from "./pagination"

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
  select: { id: true, key: true, name: true, kind: true, defaultSubscribed: true, deletedAt: true },
} as const

/** The columns a broadcast is answered with, without its body, for a list. */
const BROADCAST_SUMMARY_SELECT = {
  id: true,
  subject: true,
  preheader: true,
  status: true,
  scheduledAt: true,
  warmupCap: true,
  segmentId: true,
  approvedAt: true,
  approvedById: true,
  cancelledAt: true,
  statusReason: true,
  recipientCount: true,
  startedAt: true,
  sentAt: true,
  createdAt: true,
  updatedAt: true,
  workspaceId: true,
  topic: TOPIC_SELECT,
} as const satisfies Prisma.BroadcastSelect

const BROADCAST_SELECT = { ...BROADCAST_SUMMARY_SELECT, body: true } as const

export async function createBroadcast(options: CreateBroadcastOptions) {
  return await db.broadcast.create({ data: options, select: BROADCAST_SELECT })
}

/** A broadcast of the workspace with its body, or undefined. */
export async function findBroadcast(
  { workspaceId, id }: WorkspaceRecordKey,
  client: Transaction = db,
) {
  const broadcast = await client.broadcast.findFirst({
    where: { id, workspaceId },
    select: BROADCAST_SELECT,
  })

  return broadcast ?? undefined
}

/** The workspace's broadcasts, newest first, one page at a time, without their bodies. */
export async function listBroadcasts({
  workspaceId,
  statuses,
  page,
  perPage,
}: ListBroadcastsOptions) {
  const where: Prisma.BroadcastWhereInput = {
    workspaceId,
    ...(statuses && statuses.length > 0 && { status: { in: statuses } }),
  }

  const [data, groups] = await Promise.all([
    db.broadcast.findMany({
      where,
      select: BROADCAST_SUMMARY_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...getPagination({ page, perPage }),
    }),
    db.broadcast.groupBy({
      by: ["status"],
      where: { workspaceId },
      _count: { _all: true },
    }),
  ])

  // Each tab counts the whole workspace. Only the selected statuses count toward pagination.
  const statusCounts: Partial<Record<BroadcastStatus, number>> = {}
  let total = 0
  for (const { status, _count } of groups) {
    statusCounts[status] = _count._all
    if (!statuses?.length || statuses.includes(status)) total += _count._all
  }

  return { data, total, statusCounts }
}

/**
 * Applies `data` when the broadcast stands in one of `from` (and, given `updatedAt`, was not
 * changed since), and answers it after the move, or why the move did not happen.
 */
async function moveBroadcast(
  { workspaceId, id }: WorkspaceRecordKey,
  from: readonly BroadcastStatus[],
  data: Prisma.BroadcastUncheckedUpdateManyInput,
  updatedAt?: Date,
  client: Transaction = db,
): Promise<BroadcastMove<NonNullable<Awaited<ReturnType<typeof findBroadcast>>>>> {
  const { count } = await client.broadcast.updateMany({
    where: { id, workspaceId, status: { in: [...from] }, ...(updatedAt && { updatedAt }) },
    data,
  })

  const broadcast = await findBroadcast({ workspaceId, id }, client)
  if (!broadcast) return { error: "not_found" }
  if (count > 0) return { broadcast }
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
  return await db.$transaction(async transaction => {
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

// Failing the queued copies of a large list takes seconds, past Prisma's default of five.
const CANCEL_TIMEOUT_MS = 2 * MINUTE_MS

/**
 * Cancels a broadcast that has not started sending, or one that is paused. The copies a paused
 * one still had queued fail with the reason, in the same transaction, so none goes out later.
 */
export async function cancelBroadcast(key: WorkspaceRecordKey) {
  return await db.$transaction(
    async transaction => {
      const move = await moveBroadcast(
        key,
        CANCELLABLE_BROADCAST_STATUSES,
        { status: "cancelled", cancelledAt: new Date(), statusReason: null },
        undefined,
        transaction,
      )
      if ("broadcast" in move) {
        await transaction.message.updateMany({
          where: { broadcastId: key.id, status: "queued" },
          data: { status: "failed", statusReason: CANCELLED_COPY_REASON },
        })
      }

      return move
    },
    { timeout: CANCEL_TIMEOUT_MS },
  )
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
  return await db.subscription.count({
    where: { workspaceId, topicId, status: "subscribed", contact: { status: "active" } },
  })
}

/**
 * The broadcasts that hold the segment: those that name it, from the request for approval until
 * they end. Its conditions, sort and limit must not change under them.
 */
export async function listSegmentHoldingBroadcasts(workspaceId: string, segmentId: string) {
  return await db.broadcast.findMany({
    where: {
      workspaceId,
      segmentId,
      status: { in: [...SEGMENT_HOLDING_BROADCAST_STATUSES] },
    },
    select: { id: true, subject: true, status: true },
  })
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
