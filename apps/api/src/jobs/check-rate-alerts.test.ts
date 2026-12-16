import { describe, expect, spyOn, test } from "bun:test"
import { ALERT_MIN_SENDS } from "@chute/core/deliverability"
import { db, requireRow } from "@chute/database"
import { findOpenRateAlert } from "@chute/database/deliverability"
import { events, messages as messageTable, workspaces } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { DAY_MS } from "@underpin/utils"
import { and, eq, inArray } from "drizzle-orm"
import type { AlertSender } from "../lib/alerts"
import { checkRateAlerts, formatAlert } from "./check-rate-alerts"

const NOW = new Date("2026-11-10T12:00:00Z")

/** A sender that keeps every alert it gets. */
function createRecordingSender() {
  const texts: string[] = []
  const sender: AlertSender = { name: "Test", send: async text => void texts.push(text) }
  return { texts, sender }
}

/**
 * A workspace with a unique name, so the alerts other suites' workspaces raise in the shared
 * database are told apart, and `sends` delivered messages two days before `NOW`, of which
 * `bounces` hard-bounced.
 */
async function createSendingWorkspace(sends: number, bounces: number) {
  return await createTestWorkspace(async fixture => {
    const name = `Alerts ${crypto.randomUUID()}`
    await db.update(workspaces).set({ name }).where(eq(workspaces.id, fixture.workspace.id))

    await addMessages(fixture.workspace.id, sends, bounces)

    return { ...fixture, name }
  })
}

/** Writes messages straight to the table, the bounced ones with a permanent bounce event. */
async function addMessages(workspaceId: string, sends: number, bounces: number) {
  const createdAt = new Date(NOW.getTime() - 2 * DAY_MS)

  for (let index = 0; index < sends; index++) {
    const isBounce = index < bounces
    const message = requireRow(
      await db
        .insert(messageTable)
        .values({
          workspaceId,
          stream: "transactional",
          status: isBounce ? "bounced" : "delivered",
          to: `reader${index}@example.com`,
          from: "Chute <hello@example.com>",
          subject: "Hello",
          createdAt,
        })
        .returning(),
    )

    if (!isBounce) continue

    await db.insert(events).values({
      workspaceId,
      messageId: message.id,
      type: "bounce",
      stream: "transactional",
      bounceType: "permanent",
      externalId: message.id,
      payload: {},
      occurredAt: createdAt,
    })
  }
}

/** A sender whose channel refuses every post. */
const BROKEN_SENDER: AlertSender = {
  name: "Broken",
  send: async () => {
    throw new Error("Down")
  },
}

/** Runs the check with the console quiet, and answers the alerts that named the workspace. */
async function check(name: string, now = NOW) {
  const { texts, sender } = createRecordingSender()
  await checkQuietly([sender], now)
  return texts.filter(text => text.startsWith(name))
}

async function checkQuietly(senders: AlertSender[], now = NOW) {
  const warnings = spyOn(console, "warn").mockImplementation(() => {})
  const errors = spyOn(console, "error").mockImplementation(() => {})

  try {
    await checkRateAlerts({ senders, now })
  } finally {
    warnings.mockRestore()
    errors.mockRestore()
  }
}

/** Deletes `count` of the workspace's delivered messages, which lowers its volume. */
async function deleteDelivered(workspaceId: string, count: number) {
  const messages = await db
    .select({ id: messageTable.id })
    .from(messageTable)
    .where(and(eq(messageTable.workspaceId, workspaceId), eq(messageTable.status, "delivered")))
    .limit(count)
  await db.delete(messageTable).where(
    inArray(
      messageTable.id,
      messages.map(message => message.id),
    ),
  )
}

function getBounceKey(workspaceId: string) {
  return { workspaceId, stream: "transactional", metric: "bounce" } as const
}

describe("formatAlert", () => {
  test("names the workspace, the rate, the figures and AWS's next line", () => {
    const text = formatAlert(
      {
        workspaceId: "ws_1",
        workspaceName: "Acme",
        stream: "transactional",
        sends: 1000,
        deliveries: 970,
        hardBounces: 25,
        complaints: 0,
      },
      "bounce",
    )

    expect(text).toBe(
      "Acme (transactional): the hard bounce rate is 2.5% over the last 7 days, 25 of 1000 sends. Chute alerts above 2%, and AWS reviews the account at 5%.",
    )
  })
})

describe.skipIf(skipWithoutPostgres)("checkRateAlerts", () => {
  test("alerts once when a rate crosses the line, and once when it falls back", async () => {
    await using fixture = await createSendingWorkspace(ALERT_MIN_SENDS, 3)
    const key = getBounceKey(fixture.workspace.id)

    const first = await check(fixture.name)
    expect(first).toHaveLength(1)
    expect(first[0]).toContain("the hard bounce rate is 3%")
    expect(await findOpenRateAlert(key)).toBeDefined()

    // The rate is still above the line: the open alert stays quiet.
    expect(await check(fixture.name)).toEqual([])

    // Enough clean sends bring the rate to 1%.
    await addMessages(fixture.workspace.id, 2 * ALERT_MIN_SENDS, 0)
    const recovered = await check(fixture.name)
    expect(recovered).toEqual([
      `${fixture.name} (transactional): the hard bounce rate is back under the alert line at 1%.`,
    ])
    expect(await findOpenRateAlert(key)).toBeUndefined()
  })

  test("stays quiet below the minimum volume, whatever the rate", async () => {
    await using fixture = await createSendingWorkspace(ALERT_MIN_SENDS - 1, 20)

    expect(await check(fixture.name)).toEqual([])
  })

  test("keeps the alert open while the rate hovers between the resolve and alert lines", async () => {
    await using fixture = await createSendingWorkspace(ALERT_MIN_SENDS, 3)
    const key = getBounceKey(fixture.workspace.id)

    expect(await check(fixture.name)).toHaveLength(1)

    // 3 of 150 is 2%: at the alert line, still above the resolve line of 1.6%.
    await addMessages(fixture.workspace.id, ALERT_MIN_SENDS / 2, 0)
    expect(await check(fixture.name)).toEqual([])
    expect(await findOpenRateAlert(key)).toBeDefined()

    // 3 of 200 is 1.5%, under the resolve line.
    await addMessages(fixture.workspace.id, ALERT_MIN_SENDS / 2, 0)
    expect(await check(fixture.name)).toHaveLength(1)
    expect(await findOpenRateAlert(key)).toBeUndefined()
  })

  test("keeps the alert open when the volume drops below the minimum and the rate stays high", async () => {
    await using fixture = await createSendingWorkspace(ALERT_MIN_SENDS, 5)
    const key = getBounceKey(fixture.workspace.id)

    expect(await check(fixture.name)).toHaveLength(1)

    // 5 of 90 is a higher rate on too few sends to judge.
    await deleteDelivered(fixture.workspace.id, 10)
    expect(await check(fixture.name)).toEqual([])
    expect(await findOpenRateAlert(key)).toBeDefined()

    // A window with no sends at all leaves it open too.
    expect(await check(fixture.name, new Date(NOW.getTime() + 30 * DAY_MS))).toEqual([])
    expect(await findOpenRateAlert(key)).toBeDefined()
  })

  test("posts the alert again on the next check when every channel failed", async () => {
    await using fixture = await createSendingWorkspace(ALERT_MIN_SENDS, 3)
    const key = getBounceKey(fixture.workspace.id)

    await checkQuietly([BROKEN_SENDER])
    expect(await findOpenRateAlert(key)).toMatchObject({ notifiedAt: null })

    const retried = await check(fixture.name)
    expect(retried).toHaveLength(1)
    expect(retried[0]).toContain("the hard bounce rate is 3%")
    expect((await findOpenRateAlert(key))?.notifiedAt).toBeInstanceOf(Date)

    expect(await check(fixture.name)).toEqual([])
  })
})
