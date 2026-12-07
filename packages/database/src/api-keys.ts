import { API_KEY_PREFIX, generateApiKey, hashApiKey, isApiKeyScope } from "@chute/core/api-keys"
import { db } from "./index"

interface CreateApiKeyOptions {
  workspaceId: string
  name: string
  scopes: readonly string[]
  /** The person who made the key, or undefined for the seed script. */
  createdById?: string
}

/** A key named by its id, within the workspace that owns it. */
interface ApiKeyReference {
  workspaceId: string
  id: string
}

/** The columns a key is listed with. The hash never leaves the database. */
const API_KEY_SELECT = {
  id: true,
  name: true,
  keyHint: true,
  scopes: true,
  lastUsedAt: true,
  revokedAt: true,
  createdAt: true,
  workspaceId: true,
  createdById: true,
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

  const apiKey = await db.apiKey.create({
    data: { workspaceId, name: trimmedName, scopes: uniqueScopes, keyHash, keyHint, createdById },
    select: API_KEY_SELECT,
  })

  return { apiKey, token }
}

/** A workspace's keys, revoked ones included, newest first. */
export async function listApiKeys(workspaceId: string) {
  return await db.apiKey.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
    select: API_KEY_SELECT,
  })
}

/** The workspace's key with this id, revoked or not, or undefined. */
export async function findApiKey({ workspaceId, id }: ApiKeyReference) {
  const apiKey = await db.apiKey.findFirst({ where: { id, workspaceId }, select: API_KEY_SELECT })
  return apiKey ?? undefined
}

/**
 * Revokes a key of the workspace. Returns the key, or undefined when the workspace has no key
 * with this id. Revoking a revoked key keeps its first revocation time.
 */
export async function revokeApiKey({ workspaceId, id }: ApiKeyReference) {
  await db.apiKey.updateMany({
    where: { id, workspaceId, revokedAt: null },
    data: { revokedAt: new Date() },
  })

  return await findApiKey({ workspaceId, id })
}

/**
 * The live key a token belongs to, with its workspace and scopes. Undefined when the token is
 * malformed, unknown or revoked.
 */
export async function findApiKeyByToken(token: string) {
  if (!token.startsWith(API_KEY_PREFIX)) return

  const apiKey = await db.apiKey.findUnique({
    where: { keyHash: await hashApiKey(token) },
    select: API_KEY_SELECT,
  })

  if (!apiKey || apiKey.revokedAt) return

  return { ...apiKey, scopes: apiKey.scopes.filter(isApiKeyScope) }
}
