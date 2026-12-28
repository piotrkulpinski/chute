import { describe, expect, test } from "bun:test"
import { createTestMessage } from "@chute/database/test-messages"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { createTestKey, requestApp, requestJson, requestRpc, signUpTestPerson } from "../test-api"

interface ListBody {
  data: { id: string; status: string }[]
  total: number
}

interface DetailBody {
  id: string
  html: string | null
  text: string | null
  events: { type: string; bounceType: string | null }[]
}

interface OverviewBody {
  period: number
  streams: {
    stream: string
    sends: number
    hardBounces: number
    bounceRate: number
    daily: { sends: number }[]
    account: { sends: number; bounceRate: number } | null
  }[]
  accounts: unknown[]
}

async function createReader() {
  return await createTestWorkspace(async fixture => {
    const { token } = await createTestKey(fixture.workspace.id, ["send"])

    return { ...fixture, token, path: `/v1/workspaces/${fixture.workspace.slug}` }
  })
}

describe.skipIf(skipWithoutPostgres)("GET /v1/workspaces/{workspace}/messages", () => {
  test("lists the workspace's messages with the total, filtered by status", async () => {
    await using reader = await createReader()
    const bounced = await createTestMessage(reader.workspace.id, { status: "bounced" })
    await createTestMessage(reader.workspace.id, { status: "delivered" })

    const all = await requestJson<ListBody>(`${reader.path}/messages`, { token: reader.token })
    expect(all.status).toBe(200)
    expect(all.body.total).toBe(2)

    const filtered = await requestJson<ListBody>(
      `${reader.path}/messages?status=bounced&perPage=10`,
      { token: reader.token },
    )
    expect(filtered.body).toEqual({
      data: [expect.objectContaining({ id: bounced.id, status: "bounced" })],
      total: 1,
    })

    const several = await requestJson<ListBody>(
      `${reader.path}/messages?status[]=bounced&status[]=delivered`,
      { token: reader.token },
    )
    expect(several.body.total).toBe(2)
  })

  test("needs the send scope", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["contacts"])

    const response = await requestApp(`/v1/workspaces/${fixture.workspace.slug}/messages`, {
      token,
    })
    expect(response.status).toBe(403)
  })
})

describe.skipIf(skipWithoutPostgres)("GET /v1/workspaces/{workspace}/messages/{messageId}", () => {
  test("answers the message and its events, without the bodies a key may not read", async () => {
    await using reader = await createReader()
    const message = await createTestMessage(reader.workspace.id, {
      status: "bounced",
      events: [{ type: "bounce", bounceType: "permanent" }],
    })

    const { status, body } = await requestJson<DetailBody>(
      `${reader.path}/messages/${message.id}`,
      { token: reader.token },
    )

    expect(status).toBe(200)
    expect(body).toMatchObject({
      id: message.id,
      html: null,
      text: null,
      events: [{ type: "bounce", bounceType: "permanent" }],
    })
  })

  test("answers 404 for another workspace's message", async () => {
    await using reader = await createReader()
    await using other = await createTestWorkspace()
    const message = await createTestMessage(other.workspace.id)

    const response = await requestApp(`${reader.path}/messages/${message.id}`, {
      token: reader.token,
    })
    expect(response.status).toBe(404)
  })
})

describe.skipIf(skipWithoutPostgres)("GET /v1/workspaces/{workspace}/overview", () => {
  test("answers each stream's counts and rates over the period, day by day", async () => {
    await using reader = await createReader()
    for (let index = 0; index < 19; index++) {
      await createTestMessage(reader.workspace.id, { events: [{ type: "delivery" }] })
    }
    await createTestMessage(reader.workspace.id, {
      status: "bounced",
      events: [{ type: "bounce", bounceType: "permanent" }],
    })

    const { status, body } = await requestJson<OverviewBody>(`${reader.path}/overview?period=7`, {
      token: reader.token,
    })

    expect(status).toBe(200)
    expect(body.period).toBe(7)
    const transactional = body.streams.find(stream => stream.stream === "transactional")
    expect(transactional).toMatchObject({
      sends: 20,
      hardBounces: 1,
      bounceRate: 0.05,
    })
    expect(transactional?.daily).toHaveLength(7)
    expect(transactional?.daily.at(-1)?.sends).toBe(20)
    expect(body.streams.find(stream => stream.stream === "marketing")?.sends).toBe(0)
  })

  test("keeps the shared SES account figures from an API key", async () => {
    await using reader = await createReader()

    const { body } = await requestJson<OverviewBody>(`${reader.path}/overview`, {
      token: reader.token,
    })

    expect(body.period).toBe(30)
    expect(body.accounts).toEqual([])
    expect(body.streams.map(stream => stream.account)).toEqual([null, null])
  })

  test("gives a signed-in person the account's figures, every workspace included", async () => {
    await using reader = await createReader()
    await using other = await createTestWorkspace()
    await using person = await signUpTestPerson()
    await createTestMessage(reader.workspace.id, {
      status: "bounced",
      events: [{ type: "bounce", bounceType: "permanent" }],
    })
    await createTestMessage(other.workspace.id, { events: [{ type: "delivery" }] })

    const response = await requestRpc("overview/get", person.cookie, {
      workspace: reader.workspace.id,
      period: 7,
    })
    const { json } = (await response.json()) as { json: OverviewBody }
    const transactional = json.streams.find(stream => stream.stream === "transactional")

    expect(transactional).toMatchObject({ sends: 1, hardBounces: 1, bounceRate: 1 })
    // Other test files send at the same time, so the account holds at least these two messages.
    expect(transactional?.account?.sends).toBeGreaterThanOrEqual(2)
    expect(transactional?.account?.bounceRate).toBeLessThan(1)
  })

  test("refuses a period the overview does not offer", async () => {
    await using reader = await createReader()

    const response = await requestApp(`${reader.path}/overview?period=12`, { token: reader.token })
    expect(response.status).toBe(400)
  })
})
