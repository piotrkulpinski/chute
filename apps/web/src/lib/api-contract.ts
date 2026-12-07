import type { InferRouterInputs, InferRouterOutputs } from "@orpc/server"
import type { appRouter } from "../../../api/src/orpc/router"

/**
 * A type-only dependency on the API, so the web app types its client from the router itself.
 * It stays `import type`, which keeps server code out of the bundle.
 */

export type AppRouter = typeof appRouter
export type AppOutputs = InferRouterOutputs<AppRouter>
export type AppInputs = InferRouterInputs<AppRouter>
