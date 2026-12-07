import { describe, expect, test } from "bun:test"
import { createTestMessage } from "@chute/database/test-messages"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { createTestKey, requestApp } from "../test-api"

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
    bounceLevel: string
    daily: { sends: number }[]
  }[]
  accounts: unknown[]
}

/** A workspace with a `send` key, and the path its workspace routes live under. */
async function createReader() {
  return await createTestWorkspace(async fixture => {
    const { token } = await createTestKey(fixture.workspace.id, ["send"])

    return { ...fixture, token, path: `/v1/workspaces/${fixture.workspace.slug}` }
  })
}

async function getJson<T>(path: string, token: string) {
  const response = await requestApp(path, { token })
  return { status: response.status, body: (await response.json()) as T }
}

describe.skipIf(skipWithoutPostgres)("GET /v1/workspaces/{workspace}/messages", () => {
  test("lists the workspace's messages with the total, filtered by status", async () => {
    await using reader = await createReader()
    const bounced = await createTestMessage(reader.workspace.id, { status: "bounced" })
    await createTestMessage(reader.workspace.id, { status: "delivered" })

    const all = await getJson<ListBody>(`${reader.path}/messages`, reader.token)
    expect(all.status).toBe(200)
    expect(all.body.total).toBe(2)

    const filtered = await getJson<ListBody>(
      `${reader.path}/messages?status=bounced&perPage=10`,
      reader.token,
    )
    expect(filtered.body).toEqual({
      data: [expect.objectContaining({ id: bounced.id, status: "bounced" })],
      total: 1,
    })

    const several = await getJson<ListBody>(
      `${reader.path}/messages?status[]=bounced&status[]=delivered`,
      reader.token,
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

describe.skipIf(skipWithoutPostgres)("GET /v1/workspaces/{workspace}/messages/{id}", () => {
  test("answers the message and its events, without the bodies a key may not read", async () => {
    await using reader = await createReader()
    const message = await createTestMessage(reader.workspace.id, {
      status: "bounced",
      events: [{ type: "bounce", bounceType: "permanent" }],
    })

    const { status, body } = await getJson<DetailBody>(
      `${reader.path}/messages/${message.id}`,
      reader.token,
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

    const { status, body } = await getJson<OverviewBody>(
      `${reader.path}/overview?period=7`,
      reader.token,
    )

    expect(status).toBe(200)
    expect(body.period).toBe(7)
    const transactional = body.streams.find(stream => stream.stream === "transactional")
    expect(transactional).toMatchObject({
      sends: 20,
      hardBounces: 1,
      bounceRate: 0.05,
      bounceLevel: "review",
    })
    expect(transactional?.daily).toHaveLength(7)
    expect(transactional?.daily.at(-1)?.sends).toBe(20)
    expect(body.streams.find(stream => stream.stream === "marketing")?.sends).toBe(0)
  })

  test("keeps the shared SES account figures from an API key", async () => {
    await using reader = await createReader()

    const { body } = await getJson<OverviewBody>(`${reader.path}/overview`, reader.token)

    expect(body.period).toBe(30)
    expect(body.accounts).toEqual([])
  })

  test("refuses a period the overview does not offer", async () => {
    await using reader = await createReader()

    const response = await requestApp(`${reader.path}/overview?period=12`, { token: reader.token })
    expect(response.status).toBe(400)
  })
})
