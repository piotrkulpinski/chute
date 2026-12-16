import { API_KEY_PREFIX, generateApiKey, hashApiKey, isApiKeyScope } from "@chute/core/api-keys"
import { eq, and, desc, isNull } from "drizzle-orm"
import { db, requireRow, type WorkspaceRecordKey } from "./index"
import { apiKeys } from "./schema"

interface CreateApiKeyOptions {
  workspaceId: string
  name: string
  scopes: readonly string[]
  /** The person who made the key, or undefined for the seed script. */
  createdById?: string
}

/** The columns a key is listed with. The hash never leaves the database. */
const API_KEY_SELECT = {
  id: apiKeys.id,
  name: apiKeys.name,
  keyHint: apiKeys.keyHint,
  scopes: apiKeys.scopes,
  lastUsedAt: apiKeys.lastUsedAt,
  revokedAt: apiKeys.revokedAt,
  createdAt: apiKeys.createdAt,
  workspaceId: apiKeys.workspaceId,
  createdById: apiKeys.createdById,
} as const

/**
 * Creates a key and returns it with its token. The token is in this return value only: the
 * database keeps its hash, so the caller shows it once.
 */
export async function createApiKey({
  workspaceId,
  name,
  scopes,
  createdById,
}: CreateApiKeyOptions) {
  const trimmedName = name.trim()
  const uniqueScopes = [...new Set(scopes)]

  if (!trimmedName) throw new Error("An API key needs a name")
  if (uniqueScopes.length === 0) throw new Error("An API key needs at least one scope")

  const unknownScope = uniqueScopes.find(scope => !isApiKeyScope(scope))
  if (unknownScope !== undefined) throw new Error(`"${unknownScope}" is not an API key scope`)

  const { token, keyHash, keyHint } = await generateApiKey()

  const apiKey = requireRow(
    await db
      .insert(apiKeys)
      .values({
        workspaceId,
        name: trimmedName,
        scopes: uniqueScopes,
        keyHash,
        keyHint,
        createdById,
      })
      .returning(API_KEY_SELECT),
  )

  return { apiKey, token }
}

export async function listApiKeys(workspaceId: string) {
  return await db
    .select(API_KEY_SELECT)
    .from(apiKeys)
    .where(eq(apiKeys.workspaceId, workspaceId))
    .orderBy(desc(apiKeys.createdAt))
}

function buildKeyCondition({ workspaceId, id }: WorkspaceRecordKey) {
  return and(eq(apiKeys.id, id), eq(apiKeys.workspaceId, workspaceId))
}

export async function findApiKey(key: WorkspaceRecordKey) {
  const [apiKey] = await db.select(API_KEY_SELECT).from(apiKeys).where(buildKeyCondition(key))
  return apiKey
}

/** A second revocation keeps the first revocation time. */
export async function revokeApiKey(key: WorkspaceRecordKey) {
  await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(buildKeyCondition(key), isNull(apiKeys.revokedAt)))
  return await findApiKey(key)
}

export async function findApiKeyByToken(token: string) {
  if (!token.startsWith(API_KEY_PREFIX)) return
  const [apiKey] = await db
    .select(API_KEY_SELECT)
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, await hashApiKey(token)), isNull(apiKeys.revokedAt)))
  if (!apiKey) return
  return { ...apiKey, scopes: apiKey.scopes.filter(isApiKeyScope) }
}
