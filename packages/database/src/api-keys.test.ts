import { describe, expect, test } from "bun:test"
import { hashApiKey } from "@chute/core/api-keys"
import { eq } from "drizzle-orm"
import { createApiKey, findApiKey, findApiKeyByToken, listApiKeys, revokeApiKey } from "./api-keys"
import { db, requireRow } from "./index"
import { apiKeys } from "./schema"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace, findRejection } from "./test-workspace"

describe.skipIf(skipWithoutPostgres)("API keys", () => {
  test("stores the token's hash, never the token", async () => {
    await using fixture = await createTestWorkspace()
    const { apiKey, token } = await createApiKey({
      workspaceId: fixture.workspace.id,
      name: "App",
      scopes: ["send"],
    })

    const row = requireRow(
      await db.select().from(apiKeys).where(eq(apiKeys.id, apiKey.id)).limit(1),
    )

    expect(row.keyHash).toBe(await hashApiKey(token))
    expect(Object.values(row)).not.toContain(token)
    expect(row.keyHint).toBe(token.slice(-4))
  })

  test("finds the key a token belongs to, with its workspace and scopes", async () => {
    await using fixture = await createTestWorkspace()
    const { apiKey, token } = await createApiKey({
      workspaceId: fixture.workspace.id,
      name: "App",
      scopes: ["send", "contacts", "send"],
    })

    const found = await findApiKeyByToken(token)

    expect(found?.id).toBe(apiKey.id)
    expect(found?.workspaceId).toBe(fixture.workspace.id)
    expect(found?.scopes).toEqual(["send", "contacts"])
  })

  test("finds nothing for an unknown or malformed token", async () => {
    expect(await findApiKeyByToken("chute_unknown")).toBeUndefined()
    expect(await findApiKeyByToken("not-a-chute-token")).toBeUndefined()
    expect(await findApiKeyByToken("")).toBeUndefined()
  })

  test("refuses an unknown scope, no scopes and an empty name", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id

    expect(
      await findRejection(createApiKey({ workspaceId, name: "App", scopes: ["everything"] })),
    ).toBe('"everything" is not an API key scope')
    expect(await findRejection(createApiKey({ workspaceId, name: "App", scopes: [] }))).toContain(
      "at least one scope",
    )
    expect(
      await findRejection(createApiKey({ workspaceId, name: " ", scopes: ["send"] })),
    ).toContain("needs a name")
  })

  test("lists a workspace's keys without their hashes", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    await createApiKey({ workspaceId: fixture.workspace.id, name: "First", scopes: ["send"] })
    await createApiKey({ workspaceId: fixture.workspace.id, name: "Second", scopes: ["admin"] })
    await createApiKey({ workspaceId: other.workspace.id, name: "Other", scopes: ["send"] })

    const keys = await listApiKeys(fixture.workspace.id)

    expect(keys.map(key => key.name).toSorted()).toEqual(["First", "Second"])
    for (const key of keys) expect(key).not.toHaveProperty("keyHash")
  })

  test("finds a key by its id within its own workspace only", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { apiKey } = await createApiKey({
      workspaceId: fixture.workspace.id,
      name: "Found",
      scopes: ["send"],
    })

    expect(await findApiKey({ workspaceId: fixture.workspace.id, id: apiKey.id })).toEqual(apiKey)
    expect(await findApiKey({ workspaceId: other.workspace.id, id: apiKey.id })).toBeUndefined()
  })

  describe("revocation", () => {
    test("stops the token from authenticating", async () => {
      await using fixture = await createTestWorkspace()
      const { apiKey, token } = await createApiKey({
        workspaceId: fixture.workspace.id,
        name: "App",
        scopes: ["send"],
      })

      const revoked = await revokeApiKey({ workspaceId: fixture.workspace.id, id: apiKey.id })

      expect(revoked?.revokedAt).toBeInstanceOf(Date)
      expect(await findApiKeyByToken(token)).toBeUndefined()
    })

    test("keeps the revoked key in the list", async () => {
      await using fixture = await createTestWorkspace()
      const { apiKey } = await createApiKey({
        workspaceId: fixture.workspace.id,
        name: "App",
        scopes: ["send"],
      })

      await revokeApiKey({ workspaceId: fixture.workspace.id, id: apiKey.id })
      const [listed] = await listApiKeys(fixture.workspace.id)

      expect(listed?.id).toBe(apiKey.id)
      expect(listed?.revokedAt).toBeInstanceOf(Date)
    })

    test("keeps the first revocation time when revoked twice", async () => {
      await using fixture = await createTestWorkspace()
      const workspaceId = fixture.workspace.id
      const { apiKey } = await createApiKey({ workspaceId, name: "App", scopes: ["send"] })

      const first = await revokeApiKey({ workspaceId, id: apiKey.id })
      const second = await revokeApiKey({ workspaceId, id: apiKey.id })

      expect(second?.revokedAt).toEqual(first?.revokedAt ?? null)
    })

    test("cannot revoke another workspace's key", async () => {
      await using fixture = await createTestWorkspace()
      await using other = await createTestWorkspace()
      const { apiKey, token } = await createApiKey({
        workspaceId: other.workspace.id,
        name: "Other",
        scopes: ["send"],
      })

      const revoked = await revokeApiKey({ workspaceId: fixture.workspace.id, id: apiKey.id })

      expect(revoked).toBeUndefined()
      expect(await findApiKeyByToken(token)).toBeDefined()
    })

    test("leaves the workspace's other keys working", async () => {
      await using fixture = await createTestWorkspace()
      const workspaceId = fixture.workspace.id
      const first = await createApiKey({ workspaceId, name: "First", scopes: ["send"] })
      const second = await createApiKey({ workspaceId, name: "Second", scopes: ["send"] })

      await revokeApiKey({ workspaceId, id: first.apiKey.id })

      expect(await findApiKeyByToken(second.token)).toBeDefined()
    })
  })
})
