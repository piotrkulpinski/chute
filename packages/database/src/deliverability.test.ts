import { describe, expect, test } from "bun:test"
import { DAY_MS, HOUR_MS } from "@underpin/utils"
import { inArray } from "drizzle-orm"
import {
  findOpenRateAlert,
  markRateAlertNotified,
  listDailyCounts,
  listLatestSesAccountSnapshots,
  listWorkspaceStreamCounts,
  openRateAlert,
  recordSesAccountSnapshot,
  resolveRateAlert,
} from "./deliverability"
import { db } from "./index"
import { sesAccountSnapshots } from "./schema"
import { createTestMessage } from "./test-messages"
import { skipWithoutPostgres } from "./test-postgres"
import { insertTestRow } from "./test-rows"
import { createTestWorkspace } from "./test-workspace"

const DAY_ONE = new Date("2026-11-02T09:00:00Z")
const DAY_TWO = new Date("2026-11-03T23:30:00Z")
const WINDOW = { since: new Date("2026-11-01T00:00:00Z"), until: new Date("2026-11-05T00:00:00Z") }

const HARD_BOUNCE = { type: "bounce", bounceType: "permanent" } as const
const SOFT_BOUNCE = { type: "bounce", bounceType: "transient" } as const
const DELIVERY = { type: "delivery" } as const
const COMPLAINT = { type: "complaint" } as const

describe.skipIf(skipWithoutPostgres)("listDailyCounts", () => {
  test("counts each accepted message once per UTC day, with the events it collected", async () => {
    await using fixture = await createTestWorkspace()
    const id = fixture.workspace.id

    await createTestMessage(id, { createdAt: DAY_ONE, events: [DELIVERY] })
    // A delivery, then a complaint: one send, one delivery, one complaint.
    await createTestMessage(id, {
      status: "complained",
      createdAt: DAY_ONE,
      events: [DELIVERY, { ...COMPLAINT, occurredAt: WINDOW.until }],
    })
    // Two bounce events for one message still count as one hard bounce.
    await createTestMessage(id, {
      status: "bounced",
      createdAt: DAY_TWO,
      events: [HARD_BOUNCE, HARD_BOUNCE],
    })
    // A soft bounce counts as a send and nothing more.
    await createTestMessage(id, { status: "sent", createdAt: DAY_TWO, events: [SOFT_BOUNCE] })

    expect(await listDailyCounts(id, WINDOW)).toEqual([
      {
        stream: "transactional",
        day: new Date("2026-11-02T00:00:00Z"),
        sends: 2,
        deliveries: 2,
        hardBounces: 0,
        complaints: 1,
      },
      {
        stream: "transactional",
        day: new Date("2026-11-03T00:00:00Z"),
        sends: 2,
        deliveries: 0,
        hardBounces: 1,
        complaints: 0,
      },
    ])
  })

  test("leaves out messages SES never accepted and those outside the window", async () => {
    await using fixture = await createTestWorkspace()
    const id = fixture.workspace.id

    for (const status of ["queued", "failed", "skipped"] as const) {
      await createTestMessage(id, { status, createdAt: DAY_ONE })
    }
    await createTestMessage(id, { createdAt: new Date(WINDOW.until.getTime() + HOUR_MS) })
    await createTestMessage(id, { createdAt: new Date(WINDOW.since.getTime() - HOUR_MS) })

    expect(await listDailyCounts(id, WINDOW)).toEqual([])
  })

  test("keeps the streams apart", async () => {
    await using fixture = await createTestWorkspace()
    const id = fixture.workspace.id

    await createTestMessage(id, { createdAt: DAY_ONE })
    await createTestMessage(id, { stream: "marketing", status: "bounced", createdAt: DAY_ONE })

    const rows = await listDailyCounts(id, WINDOW)
    expect(rows.map(row => [row.stream, row.sends])).toEqual([
      ["transactional", 1],
      ["marketing", 1],
    ])
  })
})

describe.skipIf(skipWithoutPostgres)("listWorkspaceStreamCounts", () => {
  test("adds up each workspace's days per stream, with its name", async () => {
    await using fixture = await createTestWorkspace()
    const id = fixture.workspace.id

    await createTestMessage(id, { createdAt: DAY_ONE, events: [DELIVERY, DELIVERY] })
    await createTestMessage(id, { status: "bounced", createdAt: DAY_TWO, events: [HARD_BOUNCE] })
    await createTestMessage(id, { status: "sent", createdAt: DAY_TWO })

    const totals = await listWorkspaceStreamCounts(WINDOW)
    expect(totals.filter(total => total.workspaceId === id)).toEqual([
      {
        workspaceId: id,
        workspaceName: fixture.workspace.name,
        stream: "transactional",
        sends: 3,
        deliveries: 1,
        hardBounces: 1,
        complaints: 0,
      },
    ])
  })
})

describe.skipIf(skipWithoutPostgres)("rate alerts", () => {
  test("opens one alert per workspace, stream and metric until it is resolved", async () => {
    await using fixture = await createTestWorkspace()
    const key = {
      workspaceId: fixture.workspace.id,
      stream: "transactional",
      metric: "bounce",
    } as const

    const opened = await openRateAlert({ ...key, rate: 0.03, sends: 500 })
    expect(opened).toMatchObject({ ...key, rate: 0.03, sends: 500, resolvedAt: null })
    expect(opened?.id).toStartWith("alert_")

    expect(await openRateAlert({ ...key, rate: 0.04, sends: 600 })).toBeUndefined()
    expect(await findOpenRateAlert(key)).toMatchObject({ id: opened?.id })

    // Another metric of the same stream opens its own.
    expect(
      await openRateAlert({ ...key, metric: "complaint", rate: 0.001, sends: 500 }),
    ).toBeDefined()

    expect(opened?.notifiedAt).toBeNull()
    await markRateAlertNotified(opened?.id ?? "")
    expect((await findOpenRateAlert(key))?.notifiedAt).toBeInstanceOf(Date)

    expect(await resolveRateAlert(key)).toMatchObject({ id: opened?.id })
    expect(await resolveRateAlert(key)).toBeUndefined()
    expect(await findOpenRateAlert(key)).toBeUndefined()

    // A new crossing after the resolve opens a new alert.
    expect(await openRateAlert({ ...key, rate: 0.05, sends: 700 })).toBeDefined()
  })
})

describe.skipIf(skipWithoutPostgres)("SES account snapshots", () => {
  test("answers the latest snapshot of each stream", async () => {
    const status = {
      stream: "marketing",
      region: "eu-central-1",
      sendingEnabled: true,
      productionAccessEnabled: true,
      enforcementStatus: "healthy",
      max24HourSend: 50_000,
      maxSendRate: 14,
      sentLast24Hours: 1200,
      bounceRate: 0.012,
      complaintRate: null,
      ratesMeasuredAt: new Date("2026-12-01T10:00:00Z"),
    } as const

    // Ahead of any snapshot another run stored, so this test's rows are the latest.
    const later = new Date(Date.now() + DAY_MS)
    const older = await recordSesAccountSnapshot(status)
    const newer = await insertTestRow(sesAccountSnapshots, {
      ...status,
      enforcementStatus: "probation",
      checkedAt: later,
    })

    try {
      const latest = await listLatestSesAccountSnapshots()
      expect(latest.find(snapshot => snapshot.stream === "marketing")).toEqual(newer)
      expect(older.id).toStartWith("sesacct_")
    } finally {
      await db
        .delete(sesAccountSnapshots)
        .where(inArray(sesAccountSnapshots.id, [older.id, newer.id]))
    }
  })
})
