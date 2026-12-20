import { describe, expect, test } from "bun:test"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import {
  expectAnnotationsStated,
  expectDescriptionsWithin,
  measureToolsList,
} from "@underpin/mcp/testing"
import { mcpEndpoint } from "./mcp"
import { createTestKey, requestApp } from "./test-api"

interface ListedTool {
  name: string
  annotations: Record<string, boolean>
  inputSchema: { properties: { action: { enum: string[] } } }
}

interface RpcResult {
  result?: {
    tools?: ListedTool[]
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

async function listTools(token: string) {
  const tools = (await sendRpc(token, "tools/list")).body.result?.tools ?? []
  return tools.map(({ name, inputSchema, annotations }) => [
    name,
    inputSchema.properties.action.enum,
    annotations.destructiveHint,
  ])
}

describe("the MCP tool list", () => {
  test("stays within its budget for a key holding every scope an agent may hold", async () => {
    const lists = await measureToolsList(mcpEndpoint, {
      token: "chute_test",
      scopes: ["send", "contacts", "broadcasts:draft", "admin"],
      workspaceId: "ws_test",
      fetchApi: () => Promise.reject(new Error("tools/list calls no route")),
    })

    for (const { count, bytes, tools } of lists) {
      expect(count).toBe(21)
      expect(bytes).toBeLessThanOrEqual(38_300)
      expectDescriptionsWithin(tools)
      expectAnnotationsStated(tools)
    }
  })
})

describe.skipIf(skipWithoutPostgres)("the MCP server", () => {
  test("refuses a request without a key or with an unknown one", async () => {
    expect((await sendRpc(undefined, "tools/list")).status).toBe(401)
    expect((await sendRpc("chute_unknown", "tools/list")).status).toBe(401)
  })

  test("lists the actions the key's scopes allow, reads apart from writes", async () => {
    await using fixture = await createTestWorkspace()
    const admin = await createTestKey(fixture.workspace.id, ["admin"])
    const sender = await createTestKey(fixture.workspace.id, ["send"])

    expect(await listTools(admin.token)).toEqual([
      ["workspaces_read", ["list", "get"], false],
      ["api_keys_read", ["list"], false],
      ["contacts_write", ["copy"], true],
      ["contact_properties_write", ["create", "update"], true],
      ["topics_write", ["create", "update"], true],
      ["suppressions_write", ["create"], true],
    ])
    expect(await listTools(sender.token)).toEqual([
      ["workspaces_read", ["list", "get"], false],
      ["emails_read", ["get"], false],
      ["emails_write", ["send"], true],
      ["messages_read", ["list", "get"], false],
      ["overview_read", ["get"], false],
    ])
  })

  test("gives a draft key the broadcast actions, and never approval or cancelling", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["broadcasts:draft"])

    expect(await listTools(token)).toEqual([
      ["workspaces_read", ["list", "get"], false],
      ["broadcasts_read", ["list", "get", "get_results", "get_preview", "get_dry_run"], false],
      ["broadcasts_write", ["create", "update", "preview", "send_test", "schedule"], true],
    ])
  })

  test("calls an action as the key, in its own workspace unless told another", async () => {
    await using own = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { token } = await createTestKey(own.workspace.id, ["send"])

    const found = await sendRpc(token, "tools/call", {
      name: "workspaces_read",
      arguments: { action: "get" },
    })
    const refused = await sendRpc(token, "tools/call", {
      name: "workspaces_read",
      arguments: { action: "get", workspace: other.workspace.slug },
    })

    expect(JSON.parse(found.body.result?.content?.[0]?.text ?? "")).toMatchObject({
      id: own.workspace.id,
    })
    expect(refused.body.result?.isError).toBe(true)
    expect(refused.body.result?.content?.[0]?.text).toStartWith("NOT_FOUND:")
  })

  test("answers a created suppression as the body `/v1` sends", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])

    const { body } = await sendRpc(token, "tools/call", {
      name: "suppressions_write",
      arguments: { action: "create", email: "reader@example.com", reason: "bounce" },
    })

    expect(JSON.parse(body.result?.content?.[0]?.text ?? "")).toMatchObject({
      email: "reader@example.com",
      reason: "bounce",
      workspaceId: null,
      sourceWorkspaceId: fixture.workspace.id,
    })
  })

  test.todo("takes an import as large as the REST API takes", () => {
    // `@underpin/mcp` 1.0.0 reads at most 64 KB of an MCP request, while `/v1` takes an import's
    // CSV up to `MAX_IMPORT_BODY_BYTES`. Once the package takes a body limit, send about 200 KB of
    // CSV through `contacts_write` with `import` and expect every row created.
  })
})
