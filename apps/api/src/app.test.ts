import { describe, expect, test } from "bun:test"
import { app } from "./app"

describe("GET /healthz", () => {
  test("answers ok", async () => {
    const response = await app.request("/healthz")

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ok" })
  })
})

describe("GET /metrics", () => {
  test("answers the Prometheus text format, counting requests by method and status", async () => {
    await app.request("/healthz")
    const response = await app.request("/metrics")
    const body = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toStartWith("text/plain")
    expect(body).toContain("# TYPE chute_http_requests_total counter")
    expect(body).toMatch(/^chute_http_requests_total\{method="GET",status="200"\} \d+$/m)
    expect(body).toMatch(/^chute_process_start_time_seconds \d+$/m)
  })
})

describe("the body limit", () => {
  test("answers 413 for a body over the limit, before any handler reads it", async () => {
    const body = JSON.stringify({ name: "x".repeat(70 * 1024) })

    for (const path of ["/v1/workspaces", "/rpc/workspaces/create", "/api/auth/sign-up/email"]) {
      const response = await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      })

      expect(response.status).toBe(413)
    }
  })
})

describe("an unknown route", () => {
  test("answers 404", async () => {
    const response = await app.request("/nothing-here")

    expect(response.status).toBe(404)
  })
})
