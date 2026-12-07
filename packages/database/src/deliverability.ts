import type { DeliverabilityCounts } from "@chute/core/deliverability"
import { isUniqueViolation } from "./errors"
import { Prisma } from "./generated/client/client"
import type { RateMetric, SesEnforcementStatus, Stream } from "./generated/client/enums"
import { db } from "./index"

/**
 * The figures the overview and the rate alerts read: each message SES accepted, counted with the
 * events it collected. A message belongs to the day it was created, in UTC, so a bounce that
 * arrives the next morning still counts against the send that caused it.
 */

interface CountsRow {
  workspaceId: string
  workspaceName: string
  stream: Stream
  /** The UTC day, as `YYYY-MM-DD`. */
  day: string
  sends: number
  deliveries: number
  hardBounces: number
  complaints: number
}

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

export interface SesAccountSnapshotInput {
  stream: Stream
  region: string
  sendingEnabled: boolean
  productionAccessEnabled: boolean
  enforcementStatus: SesEnforcementStatus
  max24HourSend: number
  maxSendRate: number
  sentLast24Hours: number
}

interface RateAlertKey {
  workspaceId: string
  stream: Stream
  metric: RateMetric
}

// The statuses of a message SES accepted. `queued`, `failed` and `skipped` never reached it.
const SENT_STATUSES = Prisma.sql`('sent', 'delivered', 'bounced', 'complained')`

/** One row per workspace, stream and UTC day, with the counts of that day's sends. */
async function queryCounts({ since, until }: CountsWindow, workspaceId?: string) {
  const workspaceFilter =
    workspaceId === undefined ? Prisma.empty : Prisma.sql`AND m."workspaceId" = ${workspaceId}`

  return await db.$queryRaw<CountsRow[]>`
    SELECT
      m."workspaceId",
      w."name" AS "workspaceName",
      m."stream",
      to_char(m."createdAt", 'YYYY-MM-DD') AS "day",
      count(*)::int AS "sends",
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM "Event" e WHERE e."messageId" = m."id" AND e."type" = 'delivery'
      ))::int AS "deliveries",
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM "Event" e
        WHERE e."messageId" = m."id" AND e."type" = 'bounce' AND e."bounceType" = 'permanent'
      ))::int AS "hardBounces",
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM "Event" e WHERE e."messageId" = m."id" AND e."type" = 'complaint'
      ))::int AS "complaints"
    FROM "Message" m
    JOIN "Workspace" w ON w."id" = m."workspaceId"
    WHERE m."createdAt" >= ${since}
      AND m."createdAt" < ${until}
      AND m."status"::text IN ${SENT_STATUSES}
      ${workspaceFilter}
    GROUP BY 1, 2, 3, 4
    ORDER BY 4, 3
  `
}

/** Strips the row down to its counts. */
function toCounts({ sends, deliveries, hardBounces, complaints }: CountsRow) {
  return { sends, deliveries, hardBounces, complaints }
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
    ...toCounts(row),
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
  return await db.sesAccountSnapshot.create({ data: input })
}

/** The latest snapshot of each stream's account, or none for a stream never checked. */
export async function listLatestSesAccountSnapshots() {
  return await db.sesAccountSnapshot.findMany({
    distinct: ["stream"],
    orderBy: [{ stream: "asc" }, { checkedAt: "desc" }],
  })
}

/** The open alert of a workspace, stream and metric, or undefined. */
export async function findOpenRateAlert({ workspaceId, stream, metric }: RateAlertKey) {
  const alert = await db.rateAlert.findFirst({
    where: { workspaceId, stream, metric, resolvedAt: null },
  })

  return alert ?? undefined
}

/**
 * Opens an alert, or answers undefined when one is already open: a check running at the same
 * time opened it first, and only that check sends the alert.
 */
export async function openRateAlert(key: RateAlertKey & { rate: number; sends: number }) {
  try {
    return await db.rateAlert.create({ data: key })
  } catch (error) {
    // The partial unique index on open alerts refused a second one.
    if (isUniqueViolation(error)) return
    throw error
  }
}

/** Records that an alert reached its channels, so later checks stop posting it. */
export async function markRateAlertNotified(id: string) {
  await db.rateAlert.update({ where: { id }, data: { notifiedAt: new Date() } })
}

/**
 * Resolves the open alert of a workspace, stream and metric. Answers the alert it resolved, or
 * undefined when none was open, so the caller says the rate is back under the line once.
 */
export async function resolveRateAlert(key: RateAlertKey) {
  const alert = await findOpenRateAlert(key)
  if (!alert) return

  const { count } = await db.rateAlert.updateMany({
    where: { id: alert.id, resolvedAt: null },
    data: { resolvedAt: new Date() },
  })

  // A check running at the same time resolved it first, and only that check says so.
  if (count === 0) return
  return alert
}
