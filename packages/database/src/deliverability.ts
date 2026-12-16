import type { DeliverabilityCounts } from "@chute/core/deliverability"
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  lt,
  sql,
  type SQL,
} from "drizzle-orm"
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

function buildEventFilter(type: EventType) {
  const match = eq(events.type, type)
  return type === "bounce" ? and(match, eq(events.bounceType, "permanent")) : match
}

export function countMessagesWithEvent(type: EventType) {
  const match = db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.messageId, messages.id), buildEventFilter(type)))
  return countMatchingMessages(exists(match))
}

function getEventCounts(countEvent: (type: EventType) => SQL<number>) {
  return {
    deliveries: countEvent("delivery"),
    hardBounces: countEvent("bounce"),
    complaints: countEvent("complaint"),
  }
}

export const DELIVERY_COUNTS = { sends: count(), ...getEventCounts(countMessagesWithEvent) }

// Join the events once for the whole window. A message can have several events of the same
// type, and a send with no events must still count toward the total.
const REPORT_EVENTS = and(
  eq(events.messageId, messages.id),
  inArray(events.type, ["delivery", "bounce", "complaint"]),
)

function countJoinedMessages(type: EventType) {
  return sql`${countDistinct(messages.id)} filter (where ${buildEventFilter(type)})`.mapWith(Number)
}

const REPORT_COUNTS = {
  sends: countDistinct(messages.id),
  ...getEventCounts(countJoinedMessages),
}

function buildSentFilter({ since, until }: CountsWindow) {
  return and(gte(messages.createdAt, since), lt(messages.createdAt, until), SENT_FILTER)
}

/**
 * The workspace's sends per stream and UTC day in the window, oldest first. A day with no sends
 * has no row: the caller fills the gaps.
 */
export async function listDailyCounts(
  workspaceId: string,
  window: CountsWindow,
): Promise<DailyCounts[]> {
  const day = sql`date_trunc('day', ${messages.createdAt}, 'UTC')`.mapWith(messages.createdAt)
  return await db
    .select({ stream: messages.stream, day, ...REPORT_COUNTS })
    .from(messages)
    .leftJoin(events, REPORT_EVENTS)
    .where(and(eq(messages.workspaceId, workspaceId), buildSentFilter(window)))
    .groupBy(day, messages.stream)
    .orderBy(day, messages.stream)
}

/** Every workspace's sends per stream in the window, for the rate alerts. */
export async function listWorkspaceStreamCounts(
  window: CountsWindow,
): Promise<WorkspaceStreamCounts[]> {
  return await db
    .select({
      workspaceId: workspaces.id,
      workspaceName: workspaces.name,
      stream: messages.stream,
      ...REPORT_COUNTS,
    })
    .from(messages)
    .innerJoin(workspaces, eq(workspaces.id, messages.workspaceId))
    .leftJoin(events, REPORT_EVENTS)
    .where(buildSentFilter(window))
    .groupBy(workspaces.id, messages.stream)
    .orderBy(sql`date_trunc('day', min(${messages.createdAt}), 'UTC')`, messages.stream)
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
