import { getRandomString } from "@underpin/utils"

/**
 * The rules for API keys that every surface shares: the scopes a key can hold, the token
 * format, its SHA-256 hash and the scope check. Web Crypto does the hashing, so the web app can
 * read this module too.
 */

/**
 * What an API key may do. `broadcasts:approve` sends a broadcast to a list, so only a person
 * holds it: `isAgentGrantable` keeps it off every key an agent asks for.
 */
export const API_KEY_SCOPES = [
  "send",
  "contacts",
  "broadcasts:draft",
  "broadcasts:approve",
  "admin",
] as const

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number]

/**
 * The prefix every token starts with. Secret scanners match on it, so it is part of the token
 * rather than a display convention.
 */
export const API_KEY_PREFIX = "chute_"

// 43 letters and digits carry 256 bits of randomness, past any brute force.
const TOKEN_SECRET_LENGTH = 43

const HUMAN_ONLY_SCOPES: readonly ApiKeyScope[] = ["broadcasts:approve"]

/** Whether a string names a scope, for narrowing what the database or a request holds. */
export function isApiKeyScope(value: string): value is ApiKeyScope {
  return API_KEY_SCOPES.some(scope => scope === value)
}

/** Whether an agent may hold the scope. A person approves what reaches a list. */
export function isAgentGrantable(scope: ApiKeyScope) {
  return !HUMAN_ONLY_SCOPES.includes(scope)
}

/**
 * The SHA-256 of a token as 64 lowercase hex characters. Only this is stored, so a leaked
 * database dump holds nothing a caller can replay. The output must never change: a different
 * byte would orphan every stored key.
 */
export async function hashApiKey(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")
}

/** A fresh token with the two columns stored for it. The token itself is never stored. */
export async function generateApiKey() {
  const token = `${API_KEY_PREFIX}${getRandomString(TOKEN_SECRET_LENGTH)}`

  return { token, keyHash: await hashApiKey(token), keyHint: token.slice(-4) }
}

/**
 * Whether a key's scopes allow an operation that needs `required`. Scopes are independent:
 * `admin` manages the workspace and its keys and implies no other scope, so an admin key
 * cannot approve a broadcast.
 */
export function hasScope(granted: readonly string[], required: ApiKeyScope) {
  return granted.includes(required)
}
