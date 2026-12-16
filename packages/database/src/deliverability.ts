import type { DeliverabilityCounts } from "@chute/core/deliverability"
import { and, count, desc, eq, exists, gte, inArray, isNull, lt, sql, type SQL } from "drizzle-orm"
import type { EventType, RateMetric, Stream } from "./enums"
import { db, requireRow } from "./index"
import { events, messages, rateAlerts, sesAccountSnapshots, workspaces } from "./schema"

/**
 * The figures the overview and the rate alerts read: each message SES accepted, counted with the
 * events it collected. A message belongs to the day it was created, in UTC, so a bounce that
 * arrives the next morning still counts against the send that caused it.
 */

interface CountsWindow {
  since: Date
  until: Date
}

export interface DailyCounts extends DeliverabilityCounts {
  stream: Stream
  /** Midnight UTC of the day. */
  day: Date
}

export interface WorkspaceStreamCounts extends DeliverabilityCounts {
  workspaceId: string
  workspaceName: string
  stream: Stream
}

export type SesAccountSnapshotInput = Omit<
  typeof sesAccountSnapshots.$inferSelect,
  "id" | "checkedAt"
>

interface RateAlertKey {
  workspaceId: string
  stream: Stream
  metric: RateMetric
}

// The statuses of a message SES accepted. `queued`, `failed` and `skipped` never reached it.
export const SENT_FILTER = inArray(messages.status, ["sent", "delivered", "bounced", "complained"])

/** Counts messages rather than events. Several clicks or deliveries of one copy count once. */
export function countMatchingMessages(filter: SQL) {
  return sql`count(*) filter (where ${filter})`.mapWith(Number)
}

export function countMessagesWithEvent(type: EventType) {
  const match = db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.messageId, messages.id),
        eq(events.type, type),
        type === "bounce" ? eq(events.bounceType, "permanent") : undefined,
      ),
    )
  return countMatchingMessages(exists(match))
}

export const DELIVERY_COUNTS = {
  sends: count(),
  deliveries: countMessagesWithEvent("delivery"),
  hardBounces: countMessagesWithEvent("bounce"),
  complaints: countMessagesWithEvent("complaint"),
}

/** One row per workspace, stream and UTC day, with the counts of that day's sends. */
async function queryCounts({ since, until }: CountsWindow, workspaceId?: string) {
  const day = sql<string>`to_char(${messages.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`
  return await db
    .select({
      workspaceId: messages.workspaceId,
      workspaceName: workspaces.name,
      stream: messages.stream,
      day,
      ...DELIVERY_COUNTS,
    })
    .from(messages)
    .innerJoin(workspaces, eq(workspaces.id, messages.workspaceId))
    .where(
      and(
        gte(messages.createdAt, since),
        lt(messages.createdAt, until),
        SENT_FILTER,
        workspaceId === undefined ? undefined : eq(messages.workspaceId, workspaceId),
      ),
    )
    .groupBy(messages.workspaceId, workspaces.name, messages.stream, day)
    .orderBy(day, messages.stream)
}

/**
 * The workspace's sends per stream and UTC day in the window, oldest first. A day with no sends
 * has no row: the caller fills the gaps.
 */
export async function listDailyCounts(workspaceId: string, window: CountsWindow) {
  const rows = await queryCounts(window, workspaceId)

  return rows.map((row): DailyCounts => ({
    stream: row.stream,
    day: new Date(`${row.day}T00:00:00Z`),
    sends: row.sends,
    deliveries: row.deliveries,
    hardBounces: row.hardBounces,
    complaints: row.complaints,
  }))
}

/** Every workspace's sends per stream in the window, for the rate alerts. */
export async function listWorkspaceStreamCounts(window: CountsWindow) {
  const totals = new Map<string, WorkspaceStreamCounts>()

  for (const row of await queryCounts(window)) {
    const key = `${row.workspaceId}:${row.stream}`
    const total = totals.get(key) ?? {
      workspaceId: row.workspaceId,
      workspaceName: row.workspaceName,
      stream: row.stream,
      sends: 0,
      deliveries: 0,
      hardBounces: 0,
      complaints: 0,
    }

    total.sends += row.sends
    total.deliveries += row.deliveries
    total.hardBounces += row.hardBounces
    total.complaints += row.complaints
    totals.set(key, total)
  }

  return [...totals.values()]
}

/** Stores what SES answered about a stream's account. */
export async function recordSesAccountSnapshot(input: SesAccountSnapshotInput) {
  return requireRow(await db.insert(sesAccountSnapshots).values(input).returning())
}

/** The latest snapshot of each stream's account, or none for a stream never checked. */
export async function listLatestSesAccountSnapshots() {
  return await db
    .selectDistinctOn([sesAccountSnapshots.stream])
    .from(sesAccountSnapshots)
    .orderBy(sesAccountSnapshots.stream, desc(sesAccountSnapshots.checkedAt))
}

/** The open alert of a workspace, stream and metric, or undefined. */
export async function findOpenRateAlert({ workspaceId, stream, metric }: RateAlertKey) {
  const [alert] = await db
    .select()
    .from(rateAlerts)
    .where(
      and(
        eq(rateAlerts.workspaceId, workspaceId),
        eq(rateAlerts.stream, stream),
        eq(rateAlerts.metric, metric),
        isNull(rateAlerts.resolvedAt),
      ),
    )
  return alert
}

/**
 * Opens an alert, or answers undefined when one is already open: a check running at the same
 * time opened it first, and only that check sends the alert.
 */
export async function openRateAlert(key: RateAlertKey & { rate: number; sends: number }) {
  const [alert] = await db
    .insert(rateAlerts)
    .values(key)
    .onConflictDoNothing({
      target: [rateAlerts.workspaceId, rateAlerts.stream, rateAlerts.metric],
      where: isNull(rateAlerts.resolvedAt),
    })
    .returning()
  return alert
}

/** Records that an alert reached its channels, so later checks stop posting it. */
export async function markRateAlertNotified(id: string) {
  requireRow(
    await db
      .update(rateAlerts)
      .set({ notifiedAt: new Date() })
      .where(eq(rateAlerts.id, id))
      .returning({ id: rateAlerts.id }),
  )
}

/**
 * Resolves the open alert of a workspace, stream and metric. Answers the alert it resolved, or
 * undefined when none was open, so the caller says the rate is back under the line once.
 */
export async function resolveRateAlert(key: RateAlertKey) {
  const alert = await findOpenRateAlert(key)
  if (!alert) return

  const { rowCount } = await db
    .update(rateAlerts)
    .set({ resolvedAt: new Date() })
    .where(and(eq(rateAlerts.id, alert.id), isNull(rateAlerts.resolvedAt)))

  // A check running at the same time resolved it first, and only that check says so.
  if (!rowCount) return
  return alert
}
