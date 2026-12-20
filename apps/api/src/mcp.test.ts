import { describe, expect, test } from "bun:test"
import { createContactProperty } from "@chute/database/contact-properties"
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
    annotations.idempotentHint,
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
      expect(count).toBe(23)
      expect(bytes).toBeLessThanOrEqual(40_600)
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

  test("lists the actions the key's scopes allow, and marks only reads safe to repeat", async () => {
    await using fixture = await createTestWorkspace()
    const admin = await createTestKey(fixture.workspace.id, ["admin"])
    const sender = await createTestKey(fixture.workspace.id, ["send"])

    expect(await listTools(admin.token)).toEqual([
      ["workspaces_read", ["list", "get"], true],
      ["api_keys_read", ["list"], true],
      ["contacts_write", ["copy"], false],
      ["contact_properties_write", ["create", "update"], false],
      ["topics_write", ["create", "update"], false],
      ["suppressions_write", ["create"], false],
      ["blocks_read", ["list"], true],
      ["blocks_write", ["create"], false],
    ])
    expect(await listTools(sender.token)).toEqual([
      ["workspaces_read", ["list", "get"], true],
      ["emails_read", ["get"], true],
      ["emails_write", ["send"], false],
      ["messages_read", ["list", "get"], true],
      ["overview_read", ["get"], true],
    ])
  })

  test("gives a draft key the broadcast actions, and never approval or cancelling", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["broadcasts:draft"])

    expect(await listTools(token)).toEqual([
      ["workspaces_read", ["list", "get"], true],
      ["broadcasts_read", ["list", "get", "get_results", "get_preview", "get_dry_run"], true],
      ["broadcasts_write", ["create", "update", "preview", "send_test", "schedule"], false],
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

  test("refuses a `..` argument, which would reach a shorter path", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])

    const { body } = await sendRpc(token, "tools/call", {
      name: "topics_write",
      arguments: { action: "update", topicId: "..", name: "Renamed" },
    })

    expect(body.result?.content?.[0]?.text).toStartWith("BAD_REQUEST:")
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

  test("filters contacts by a property", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["contacts"])
    await createContactProperty({
      workspaceId: fixture.workspace.id,
      name: "plan",
      type: "enum",
      label: "Plan",
      options: ["free", "pro"],
    })
    for (const [email, plan] of [
      ["ann@example.com", "pro"],
      ["ben@example.com", "free"],
    ]) {
      await sendRpc(token, "tools/call", {
        name: "contacts_write",
        arguments: { action: "upsert", email, properties: { plan } },
      })
    }

    const { body } = await sendRpc(token, "tools/call", {
      name: "contacts_read",
      arguments: { action: "list", where: [{ property: "plan", operator: "eq", value: "pro" }] },
    })

    expect(JSON.parse(body.result?.content?.[0]?.text ?? "")).toMatchObject({
      data: [{ email: "ann@example.com" }],
      total: 1,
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
      name: "contacts_write",
      arguments: {
        action: "import",
        csv: ["email,note", ...rows].join("\n"),
        mapping: { email: "email", note: "skip" },
      },
    })

    expect(status).toBe(200)
    expect(JSON.parse(body.result?.content?.[0]?.text ?? "")).toMatchObject({ created: 100 })
  })
})
