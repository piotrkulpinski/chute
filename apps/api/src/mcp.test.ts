import { describe, expect, test } from "bun:test"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { getMcpTools } from "./mcp"
import { createTestKey, requestApp } from "./test-api"

interface RpcResult {
  result?: {
    tools?: { name: string; annotations: Record<string, boolean> }[]
    content?: { type: string; text: string }[]
    isError?: boolean
  }
}

/** One JSON-RPC call as a 2025-era client sends it, with the answer read off the wire. */
async function sendRpc(token: string | undefined, method: string, params = {}) {
  const response = await requestApp("/mcp", {
    method: "POST",
    token,
    headers: {
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
    },
    body: { jsonrpc: "2.0", id: 1, method, params },
  })
  const text = await response.text()
  // A 2025-era answer is one server-sent event whose data is the JSON-RPC message.
  const json = text.startsWith("{")
    ? text
    : (text.split("\n").find(line => line.startsWith("data: ")) ?? "").slice(6)

  return { status: response.status, body: JSON.parse(json) as RpcResult }
}

describe("getMcpTools", () => {
  test("leaves out person-only procedures and those that opt out", () => {
    expect(getMcpTools().map(tool => tool.name)).toEqual([
      "listWorkspaces",
      "getWorkspace",
      "listApiKeys",
      "sendEmail",
      "getEmail",
      "listMessages",
      "getMessage",
      "listContacts",
      "exportContacts",
      "searchContacts",
      "getContact",
      "createContact",
      "upsertContact",
      "bulkUpsertContacts",
      "importContacts",
      "copyContacts",
      "subscribeContact",
      "createContactPreferencesUrl",
      "deleteContact",
      "listContactSources",
      "listContactProperties",
      "createContactProperty",
      "updateContactProperty",
      "listTopics",
      "createTopic",
      "updateTopic",
      "listSubscriptions",
      "updateSubscriptions",
      "listSegments",
      "getSegment",
      "createSegment",
      "updateSegment",
      "deleteSegment",
      "getSegmentCount",
      "previewSegment",
      "listSuppressions",
      "createSuppression",
      "listBroadcasts",
      "getBroadcast",
      "getBroadcastResults",
      "createBroadcast",
      "updateBroadcast",
      "getBroadcastPreview",
      "previewBroadcast",
      "sendBroadcastTest",
      "scheduleBroadcast",
      "getBroadcastDryRun",
      "listBlocks",
      "createBlock",
      "getOverview",
    ])
  })
})

describe.skipIf(skipWithoutPostgres)("the MCP server", () => {
  test("refuses a request without a key or with an unknown one", async () => {
    expect((await sendRpc(undefined, "tools/list")).status).toBe(401)
    expect((await sendRpc("chute_unknown", "tools/list")).status).toBe(401)
  })

  test("lists the tools the key's scopes allow", async () => {
    await using fixture = await createTestWorkspace()
    const admin = await createTestKey(fixture.workspace.id, ["admin"])
    const sender = await createTestKey(fixture.workspace.id, ["send"])

    const adminTools = (await sendRpc(admin.token, "tools/list")).body.result?.tools ?? []
    const senderTools = (await sendRpc(sender.token, "tools/list")).body.result?.tools ?? []

    expect(adminTools.map(tool => [tool.name, tool.annotations.readOnlyHint])).toEqual([
      ["listWorkspaces", true],
      ["getWorkspace", true],
      ["listApiKeys", true],
      ["copyContacts", false],
      ["createContactProperty", false],
      ["updateContactProperty", false],
      ["createTopic", false],
      ["updateTopic", false],
      ["createSuppression", false],
      ["listBlocks", true],
      ["createBlock", false],
    ])
    expect(senderTools.map(tool => [tool.name, tool.annotations.readOnlyHint])).toEqual([
      ["listWorkspaces", true],
      ["getWorkspace", true],
      ["sendEmail", false],
      ["getEmail", true],
      ["listMessages", true],
      ["getMessage", true],
      ["getOverview", true],
    ])
  })

  test("gives a draft key the broadcast tools, and never approval or cancelling", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["broadcasts:draft"])

    const tools = (await sendRpc(token, "tools/list")).body.result?.tools ?? []

    expect(tools.map(tool => tool.name)).toEqual([
      "listWorkspaces",
      "getWorkspace",
      "listBroadcasts",
      "getBroadcast",
      "getBroadcastResults",
      "createBroadcast",
      "updateBroadcast",
      "getBroadcastPreview",
      "previewBroadcast",
      "sendBroadcastTest",
      "scheduleBroadcast",
      "getBroadcastDryRun",
    ])
  })

  test("marks a write that repeats safely as idempotent", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["contacts"])

    const tools = (await sendRpc(token, "tools/list")).body.result?.tools ?? []
    const hints = Object.fromEntries(
      tools.map(tool => [tool.name, tool.annotations.idempotentHint]),
    )

    expect(hints).toMatchObject({
      upsertContact: true,
      createContact: false,
      getContact: true,
      updateSubscriptions: true,
      createContactPreferencesUrl: true,
      updateSegment: true,
      getSegmentCount: true,
    })
  })

  test("calls a tool as the key, within its workspace", async () => {
    await using own = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { token } = await createTestKey(own.workspace.id, ["send"])

    const found = await sendRpc(token, "tools/call", {
      name: "getWorkspace",
      arguments: { workspace: own.workspace.slug },
    })
    const refused = await sendRpc(token, "tools/call", {
      name: "getWorkspace",
      arguments: { workspace: other.workspace.slug },
    })

    expect(JSON.parse(found.body.result?.content?.[0]?.text ?? "")).toMatchObject({
      id: own.workspace.id,
    })
    expect(refused.body.result?.isError).toBe(true)
    expect(refused.body.result?.content?.[0]?.text).toStartWith("NOT_FOUND:")
  })

  test("answers a created suppression as the body `/v1` sends, and marks it idempotent", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])

    const tools = (await sendRpc(token, "tools/list")).body.result?.tools ?? []
    const { body } = await sendRpc(token, "tools/call", {
      name: "createSuppression",
      arguments: {
        workspace: fixture.workspace.slug,
        email: "reader@example.com",
        reason: "bounce",
      },
    })

    expect(tools.find(tool => tool.name === "createSuppression")?.annotations).toMatchObject({
      idempotentHint: true,
    })
    expect(JSON.parse(body.result?.content?.[0]?.text ?? "")).toMatchObject({
      email: "reader@example.com",
      reason: "bounce",
      workspaceId: null,
      sourceWorkspaceId: fixture.workspace.id,
    })
  })

  test("takes an import as large as the REST API takes", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["contacts"])
    // About 200 KB of CSV, far past the 64 KB a request on the default limit reads. The rows are
    // few and the skipped cells long, so the body is large and the writes stay quick.
    const rows = Array.from(
      { length: 100 },
      (_, index) => `user${index}@example.com,${"x".repeat(2000)}`,
    )

    const { status, body } = await sendRpc(token, "tools/call", {
      name: "importContacts",
      arguments: {
        workspace: fixture.workspace.slug,
        csv: ["email,note", ...rows].join("\n"),
        mapping: { email: "email", note: "skip" },
      },
    })

    expect(status).toBe(200)
    expect(JSON.parse(body.result?.content?.[0]?.text ?? "")).toMatchObject({ created: 100 })
  })
})
