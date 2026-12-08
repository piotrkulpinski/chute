import { createORPCClient, ORPCError } from "@orpc/client"
import { RPCLink } from "@orpc/client/fetch"
import { SimpleCsrfProtectionLinkPlugin } from "@orpc/client/plugins"
import type { RouterClient } from "@orpc/server"
import { createTanstackQueryUtils } from "@orpc/tanstack-query"
import { notFound } from "@tanstack/react-router"
import type { AppRouter } from "~/lib/api-contract"

/**
 * The web app's API client. It calls `/rpc` on its own origin (Vite's proxy in dev), where the
 * session cookie counts, and sends the header the server's CSRF check asks for, which a form on
 * another site cannot send.
 */
const link = new RPCLink({
  url: `${location.origin}/rpc`,
  plugins: [new SimpleCsrfProtectionLinkPlugin()],
})

const client: RouterClient<AppRouter> = createORPCClient(link)

export const orpc = createTanstackQueryUtils(client)

// How many more tries a request that got no answer earns.
const NETWORK_RETRIES = 3

/**
 * Whether a failed query asks once more. A 4xx answer comes back the same the second time, so
 * it never does. A server failure earns one retry, and a request with no answer at all earns
 * `NETWORK_RETRIES`.
 */
export function isRetryable(failureCount: number, error: unknown) {
  if (!(error instanceof ORPCError)) return failureCount < NETWORK_RETRIES
  if (error.status >= 400 && error.status < 500) return false
  return failureCount < 1
}

/**
 * Rethrows a loader's failed request, with a `NOT_FOUND` answer as the router's 404, so the page
 * shows the not-found screen rather than an error: `ensureQueryData(...).catch(rethrowNotFound)`.
 */
export function rethrowNotFound(error: unknown): never {
  if (error instanceof ORPCError && error.code === "NOT_FOUND") throw notFound()
  throw error
}
