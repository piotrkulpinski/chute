import type { ApiKeyScope } from "@chute/core/api-keys"
import { db } from "@chute/database"
import { createApiKey } from "@chute/database/api-keys"
import { users } from "@chute/database/schema"
import { eq } from "drizzle-orm"
import { app } from "./app"
import { env } from "./env"

const PASSWORD = "correct horse battery staple"

/** A key on a test workspace with the given scopes, and its token. */
export async function createTestKey(workspaceId: string, scopes: ApiKeyScope[]) {
  return await createApiKey({ workspaceId, name: "Test key", scopes })
}

interface RequestOptions {
  method?: string
  token?: string
  body?: unknown
  headers?: Record<string, string>
  /** Stands in for the Bun server, whose `timeout` raises one request's idle timeout. */
  server?: { timeout: (request: Request, seconds: number) => void }
}

/** One request to the app, as a client sends it, answered without opening a port. */
export async function requestApp(
  path: string,
  { method = "GET", token, body, headers = {}, server }: RequestOptions = {},
) {
  return await app.request(
    path,
    {
      method,
      headers: {
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
        ...(body !== undefined && { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    server,
  )
}

/** One request to the app, with its status and its body read as JSON. */
export async function requestJson<T>(path: string, options?: RequestOptions) {
  const response = await requestApp(path, options)
  return { status: response.status, body: (await response.json()) as T }
}

/**
 * One call on `/rpc`, such as `topics/delete`, as the web app sends it: the input wrapped in
 * `json`, signed in with the cookie and carrying the CSRF header.
 */
export async function requestRpc(procedure: string, cookie: string, input: object) {
  return await requestApp(`/rpc/${procedure}`, {
    method: "POST",
    headers: { cookie, "x-csrf-token": "orpc" },
    body: { json: input },
  })
}

interface TestPersonOptions {
  /**
   * Marks two-factor sign-in as set up, which every procedure needs from a session. A test of
   * the setup itself leaves it off.
   */
  twoFactor?: boolean
}

/** The `name=value` pairs a response sets, joined as a `Cookie` header sends them back. */
export function getCookieHeader(response: Response) {
  return response.headers
    .getSetCookie()
    .map(value => value.split(";")[0])
    .join("; ")
}

/**
 * Signs a fresh person up, and deletes them with their sessions at the end of the test. The
 * cookie signs a `/rpc` request in, sent with `x-csrf-token`.
 */
export async function signUpTestPerson({ twoFactor = true }: TestPersonOptions = {}) {
  const email = `test-${crypto.randomUUID()}@example.com`
  const response = await requestApp("/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: env.BETTER_AUTH_URL },
    body: { email, name: "Test person", password: PASSWORD },
  })
  const { user } = (await response.json()) as { user: { id: string } }
  const cookie = getCookieHeader(response)

  // Stands in for a finished setup: the setup's own test runs it through the real routes.
  if (twoFactor) await db.update(users).set({ twoFactorEnabled: true }).where(eq(users.id, user.id))

  return {
    response,
    user,
    email,
    password: PASSWORD,
    cookie,
    [Symbol.asyncDispose]: async () => {
      await db.delete(users).where(eq(users.email, email))
    },
  }
}
