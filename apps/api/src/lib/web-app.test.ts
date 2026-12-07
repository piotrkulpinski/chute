import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Hono } from "hono"
import { isApiPath, serveWebApp } from "./web-app"

const INDEX_HTML = "<!doctype html><title>Chute</title>"

const root = mkdtempSync(join(tmpdir(), "chute-web-"))
mkdirSync(join(root, "assets"))
writeFileSync(join(root, "index.html"), INDEX_HTML)
writeFileSync(join(root, "favicon.svg"), "<svg/>")
writeFileSync(join(root, "assets", "index-abc123.js"), "console.log(1)")

afterAll(() => rmSync(root, { recursive: true, force: true }))

function createApp() {
  const app = new Hono()
  app.get("/healthz", context => context.json({ status: "ok" }))
  serveWebApp(app, root)
  return app
}

describe("isApiPath", () => {
  test("matches the API's paths by whole segment", () => {
    for (const path of ["/api/auth/session", "/rpc/workspaces/list", "/v1", "/v1/workspaces"]) {
      expect(isApiPath(path)).toBe(true)
    }
    for (const path of ["/mcp", "/healthz", "/metrics"]) {
      expect(isApiPath(path)).toBe(true)
    }
  })

  test("leaves a workspace slug that starts like an API path to the web app", () => {
    for (const path of ["/apify", "/rpcs/messages", "/v1ctor", "/mcpher", "/healthzone", "/"]) {
      expect(isApiPath(path)).toBe(false)
    }
  })
})

describe("serveWebApp", () => {
  test("answers index.html for a client-side route, revalidated on every load", async () => {
    const response = await createApp().request("/apify/messages")

    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-cache")
    expect(response.headers.get("etag")).toBeTruthy()
    expect(await response.text()).toBe(INDEX_HTML)
  })

  test("keeps the API's own routes ahead of the web app", async () => {
    const response = await createApp().request("/healthz")

    expect(await response.json()).toEqual({ status: "ok" })
  })

  test("answers 404 for an unknown API path instead of the page", async () => {
    for (const path of ["/rpc/unknown", "/v1/unknown", "/api/unknown", "/metrics"]) {
      const response = await createApp().request(path)

      expect(response.status).toBe(404)
    }
  })

  test("serves a hashed asset with a year-long cache", async () => {
    const response = await createApp().request("/assets/index-abc123.js")

    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toContain("immutable")
    expect(await response.text()).toBe("console.log(1)")
  })

  test("answers 404 for a missing asset instead of the page", async () => {
    const response = await createApp().request("/assets/index-gone.js")

    expect(response.status).toBe(404)
  })

  test("serves a file at the root of the build", async () => {
    const response = await createApp().request("/favicon.svg")

    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("public, max-age=86400")
  })

  test("adds no route when the build is missing", async () => {
    const app = new Hono()
    serveWebApp(app, join(root, "missing"))

    const response = await app.request("/messages")

    expect(response.status).toBe(404)
  })
})
