import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { db } from "@chute/database"
import { sesAccountSnapshots } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { findRejection } from "@chute/database/test-workspace"
import { eq } from "drizzle-orm"
import { createSesAccount, type SesV2Sender } from "../lib/ses-account"
import { syncSesAccounts } from "./sync-ses-accounts"

// A region no deploy uses, so the snapshots this suite stores are told apart and deleted.
const TEST_REGION = "test-region-1"

function createAccount(send: SesV2Sender["send"], stream: "transactional" | "marketing") {
  return createSesAccount({ stream, region: TEST_REGION, client: { send } })
}

afterEach(async () => {
  await db.delete(sesAccountSnapshots).where(eq(sesAccountSnapshots.region, TEST_REGION))
})

describe.skipIf(skipWithoutPostgres)("syncSesAccounts", () => {
  test("stores what each account answers", async () => {
    const account = createAccount(
      async () => ({
        SendingEnabled: true,
        ProductionAccessEnabled: true,
        EnforcementStatus: "HEALTHY",
        SendQuota: { Max24HourSend: 50_000, MaxSendRate: 14, SentLast24Hours: 321 },
      }),
      "transactional",
    )

    await syncSesAccounts([account])

    const snapshots = await db
      .select()
      .from(sesAccountSnapshots)
      .where(eq(sesAccountSnapshots.region, TEST_REGION))
    expect(snapshots).toEqual([
      expect.objectContaining({
        stream: "transactional",
        sendingEnabled: true,
        enforcementStatus: "healthy",
        max24HourSend: 50_000,
        sentLast24Hours: 321,
      }),
    ])
  })

  test("does nothing without an account", async () => {
    await syncSesAccounts([])
    expect(await db.$count(sesAccountSnapshots, eq(sesAccountSnapshots.region, TEST_REGION))).toBe(
      0,
    )
  })

  test("still reads the other accounts when one fails, then throws to be retried", async () => {
    const failing = createAccount(async () => {
      throw new Error("Throttled")
    }, "marketing")
    const working = createAccount(async () => ({ SendingEnabled: false }), "transactional")

    const errors = spyOn(console, "error").mockImplementation(() => {})
    try {
      expect(await findRejection(syncSesAccounts([failing, working]))).toContain("marketing")
    } finally {
      errors.mockRestore()
    }

    const snapshots = await db
      .select()
      .from(sesAccountSnapshots)
      .where(eq(sesAccountSnapshots.region, TEST_REGION))
    expect(snapshots.map(snapshot => [snapshot.stream, snapshot.sendingEnabled])).toEqual([
      ["transactional", false],
    ])
  })
})
