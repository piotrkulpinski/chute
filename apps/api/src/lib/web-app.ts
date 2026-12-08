import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { DAY_SECONDS } from "@underpin/utils"
import type { Env, Hono } from "hono"
import { serveStatic } from "hono/bun"
import { etag } from "hono/etag"

/**
 * Serves the built web app from the API process, so the app and the API share one origin in
 * production. In dev Vite serves the app and proxies the API's paths here instead.
 */

/**
 * The paths the API owns. A request under one never falls through to `index.html`, so an
 * unknown API path stays a 404 and never reads as a page. Each is anchored to a whole segment,
 * because workspace slugs share the URL space.
 */
const API_PATH = /^\/(?:api|rpc|v1)(?:\/|$)|^\/(?:mcp|healthz|metrics)$/

/** Whether a path belongs to the API rather than to the web app's client-side routes. */
export function isApiPath(path: string) {
  return API_PATH.test(path)
}

/**
 * Adds the web app's routes to `app`, after every API route: the hashed assets, the files at the
 * root of the build, and `index.html` for every other GET. Does nothing when `root` holds no
 * build, as in dev and in the tests.
 */
export function serveWebApp<AppEnv extends Env>(app: Hono<AppEnv>, root: string) {
  if (!existsSync(resolve(root, "index.html"))) return

  // Vite names each asset by its content hash, so a browser may keep it for a year.
  app.use(
    "/assets/*",
    serveStatic({
      root,
      onFound: (_path, context) => {
        context.header("Cache-Control", `public, max-age=${365 * DAY_SECONDS}, immutable`)
      },
    }),
  )

  // A missing chunk is a 404, never `index.html`: a CDN would cache that HTML under the
  // script's URL.
  app.all("/assets/*", context => context.notFound())

  // The files at the root of the build, such as the favicon. Their names carry no hash, so a
  // changed file reaches a visitor within a day.
  for (const file of readdirSync(root)) {
    if (file === "index.html" || !statSync(resolve(root, file)).isFile()) continue

    app.get(
      `/${file}`,
      serveStatic({
        root,
        onFound: (_path, context) => {
          context.header("Cache-Control", `public, max-age=${DAY_SECONDS}`)
        },
      }),
    )
  }

  // Every other GET is a client-side route. `index.html` names the current chunks, so it
  // revalidates on every load, and the ETag turns that revalidation into a 304.
  const indexHtml = readFileSync(resolve(root, "index.html"), "utf8")

  app.get("*", etag(), async (context, next) => {
    if (isApiPath(context.req.path)) return await next()

    context.header("Cache-Control", "no-cache")
    return context.html(indexHtml)
  })
}
