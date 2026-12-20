import { resolve } from "node:path"
import { MAX_IMPORT_BODY_BYTES } from "@chute/core/contacts"
import { findWorkspaceByHost } from "@chute/database/workspaces"
import { OpenAPIHandler } from "@orpc/openapi/fetch"
import { RPCHandler } from "@orpc/server/fetch"
import { SimpleCsrfProtectionHandlerPlugin } from "@orpc/server/plugins"
import { type Context, Hono, type MiddlewareHandler } from "hono"
import { bodyLimit } from "hono/body-limit"
import { auth } from "./lib/auth"
import { formatMetrics, recordRequest } from "./lib/metrics"
import {
  getRequestHost,
  isMetricsHost,
  isPrivateHost,
  isPublicPath,
  isUngatedPath,
} from "./lib/public-host"
import { serveWebApp } from "./lib/web-app"
import { serveWorkspaceIcon } from "./lib/workspace-icon"
import { serveMcp } from "./mcp"
import { OPENAPI_PREFIX } from "./orpc/openapi"
import { findBearerToken, type ProcedureContext } from "./orpc/procedures"
import { appRouter } from "./orpc/router"
import { servePublicRequest } from "./public/routes"

const RPC_PREFIX = "/rpc"

/**
 * The largest request body `/rpc`, `/v1` and `/api/auth` read. A workspace or key write is a
 * few hundred bytes. A route that takes more, such as a rendered email, gets a limit of its own
 * in `ROUTE_BODY_LIMITS`.
 */
const MAX_BODY_BYTES = 64 * 1024

/**
 * The largest body a send reads: a rendered HTML email with its text part. Gmail clips an email
 * past 102 KB, so a real one sits far below this.
 */
const MAX_EMAIL_BODY_BYTES = 2 * 1024 * 1024

/** The largest body a bulk upsert reads: 100 contacts, each with its properties. */
const MAX_BULK_BODY_BYTES = 1024 * 1024

const ROUTE_BODY_LIMITS = [
  {
    path: new RegExp(
      `^(?:${OPENAPI_PREFIX}/workspaces/[^/]+/emails(?:/send)?|${RPC_PREFIX}/emails/send)$`,
    ),
    maxSize: MAX_EMAIL_BODY_BYTES,
  },
  {
    path: new RegExp(
      `^(?:${OPENAPI_PREFIX}/workspaces/[^/]+/contacts/bulk|${RPC_PREFIX}/contacts/bulkUpsert)$`,
    ),
    maxSize: MAX_BULK_BODY_BYTES,
  },
  {
    path: new RegExp(
      `^(?:${OPENAPI_PREFIX}/workspaces/[^/]+/contacts/(?:import|copy)|${RPC_PREFIX}/contacts/(?:import|copy))$`,
    ),
    maxSize: MAX_IMPORT_BODY_BYTES,
  },
]

function createBodyLimit(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: context =>
      context.json(
        {
          code: "PAYLOAD_TOO_LARGE",
          status: 413,
          message: `The body is over ${maxSize / 1024} KB. Send a smaller one.`,
        },
        413,
      ),
  })
}

const limitBody = createBodyLimit(MAX_BODY_BYTES)

const ROUTE_LIMITS = ROUTE_BODY_LIMITS.map(({ path, maxSize }) => ({
  path,
  limit: createBodyLimit(maxSize),
}))

async function limitApiBody(...[context, next]: Parameters<MiddlewareHandler>) {
  const route = ROUTE_LIMITS.find(({ path }) => path.test(context.req.path))
  return await (route?.limit ?? limitBody)(context, next)
}

// The web app's handler. Every call carries `x-csrf-token`, which a cross-site form cannot send,
// so the session cookie it rides on cannot be used from another site.
const rpcHandler = new RPCHandler(appRouter, { plugins: [new SimpleCsrfProtectionHandlerPlugin()] })

// The API for agents and apps, documented by `openapi.json`. It takes an API key alone.
const openApiHandler = new OpenAPIHandler(appRouter)

/**
 * What Hono receives as its env: the Bun server, when one serves the app. Its `timeout` raises
 * one request's idle timeout. A test's `app.request` passes no server.
 */
interface ServerEnv {
  Bindings: { timeout?: (request: Request, seconds: number) => void }
}

function getTimeoutExtender(context: Context<ServerEnv>) {
  return (seconds: number) => context.env?.timeout?.(context.req.raw, seconds)
}

function serveRouter(
  handler: RPCHandler<ProcedureContext> | OpenAPIHandler<ProcedureContext>,
  prefix: `/${string}`,
  acceptsSession: boolean,
): MiddlewareHandler<ServerEnv> {
  return async (context, next) => {
    const { matched, response } = await handler.handle(context.req.raw, {
      prefix,
      context: {
        headers: context.req.raw.headers,
        acceptsSession,
        extendTimeout: getTimeoutExtender(context),
      },
    })

    if (matched) return context.newResponse(response.body, response)
    await next()
  }
}

export const app = new Hono<ServerEnv>()

app.use(async (context, next) => {
  await next()
  recordRequest(context.req.method, context.res.status)
})

app.get("/healthz", context => context.json({ status: "ok" }))

// A workspace's public domain serves its recipients' pages and nothing else. On a private host
// the public paths answer 404, so a link only works on the domain it was sent with, and the
// lookup is skipped, so the built web app's files load without the database. Any other host
// gets only the health check: a proxy that forwards a stray domain must not expose the API.
app.use(async (context, next) => {
  const host = getRequestHost(context.req.url)
  if (isPrivateHost(host)) {
    if (isPublicPath(context.req.path)) return context.notFound()
    return await next()
  }

  const workspace = await findWorkspaceByHost(host)
  if (workspace) return await servePublicRequest(context.req.raw, workspace)
  if (isUngatedPath(context.req.path)) return await next()

  return context.notFound()
})

app.get("/metrics", context => {
  if (!isMetricsHost(getRequestHost(context.req.url))) return context.notFound()
  return context.body(formatMetrics(), 200, { "content-type": "text/plain; version=0.0.4" })
})

// The limit runs as a handler of the route itself: an `app.use` on a path under `/api/auth`
// changes how Hono matches the route, and Better Auth then answers 404.
app.on(["GET", "POST"], "/api/auth/*", limitBody, context => auth.handler(context.req.raw))

app.get("/api/workspaces/:id/icon", async context => {
  const headers = context.req.raw.headers
  const session = headers.has("authorization") ? null : await auth.api.getSession({ headers })
  if (!session?.user.twoFactorEnabled) {
    return context.body(null, 404, { "Cache-Control": "no-store" })
  }

  return await serveWorkspaceIcon(context.req.param("id"), context.req.query("v"))
})

app.use(`${RPC_PREFIX}/*`, limitApiBody)

app.use(`${RPC_PREFIX}/*`, serveRouter(rpcHandler, RPC_PREFIX, true))

app.use(`${OPENAPI_PREFIX}/*`, limitApiBody)

// `@underpin/email` up to 0.18.0 posts every send here. Remove once every app sends to
// `/emails/send`.
app.post(`${OPENAPI_PREFIX}/workspaces/:workspace/emails`, async context => {
  const url = new URL(context.req.url)
  url.pathname += "/send"
  return await app.fetch(new Request(url, context.req.raw), context.env)
})

app.use(`${OPENAPI_PREFIX}/*`, serveRouter(openApiHandler, OPENAPI_PREFIX, false))

// A tool call goes through the app in process, and a long one raises the MCP request's timeout.
app.all("/mcp", context => {
  const extendTimeout = getTimeoutExtender(context)
  return serveMcp(
    context.req.raw,
    findBearerToken(context.req.header("authorization") ?? null),
    async request =>
      await app.fetch(request, { timeout: (_, seconds: number) => extendTimeout(seconds) }),
  )
})

// The built web app, served last so every API route above wins. Absent in dev and the tests.
serveWebApp(app, resolve(import.meta.dirname, "../../web/dist"))
