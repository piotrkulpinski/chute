import { describe, expect, test } from "bun:test"
import { env } from "../env"
import {
  getRequestHost,
  isMetricsHost,
  isPrivateHost,
  isPublicPath,
  isUngatedPath,
} from "./public-host"

describe("isPrivateHost", () => {
  test("accepts the app's own host and loopback", () => {
    expect(isPrivateHost(new URL(env.BETTER_AUTH_URL).hostname)).toBe(true)
    expect(isPrivateHost("localhost")).toBe(true)
    expect(isPrivateHost("127.0.0.1")).toBe(true)
    expect(isPrivateHost("[::1]")).toBe(true)
  })

  test("rejects any other host, a name under localhost included", () => {
    expect(isPrivateHost("news.example.com")).toBe(false)
    expect(isPrivateHost("news.localhost")).toBe(false)
    expect(isPrivateHost("10.0.0.5")).toBe(false)
  })
})

describe("isUngatedPath", () => {
  test("accepts only the health check", () => {
    expect(isUngatedPath("/healthz")).toBe(true)
    expect(isUngatedPath("/metrics")).toBe(false)
    expect(isUngatedPath("/v1/workspaces")).toBe(false)
    expect(isUngatedPath("/")).toBe(false)
  })
})

describe("isMetricsHost", () => {
  const options = { appHost: "chute.example.com", privateHosts: ["chute", "chute.example.com"] }

  test("accepts loopback and the private names", () => {
    expect(isMetricsHost("127.0.0.1", options)).toBe(true)
    expect(isMetricsHost("localhost", { ...options, appHost: "localhost" })).toBe(true)
    expect(isMetricsHost("chute", options)).toBe(true)
  })

  test("refuses the web app's own host and any other name", () => {
    expect(isMetricsHost("chute.example.com", options)).toBe(false)
    expect(isMetricsHost("www.chute.example.com", options)).toBe(false)
    expect(isMetricsHost("10.0.0.5", options)).toBe(false)
  })
})

describe("isPublicPath", () => {
  test("matches the public routes by whole segment", () => {
    expect(isPublicPath("/confirm/token")).toBe(true)
    expect(isPublicPath("/unsubscribe")).toBe(true)
    expect(isPublicPath("/preferences-old")).toBe(false)
  })
})

describe("getRequestHost", () => {
  test("lowercases the host and drops its port and trailing dot", () => {
    expect(getRequestHost("https://News.Example.com.:8443/path")).toBe("news.example.com")
    expect(getRequestHost("http://[::1]:6971/healthz")).toBe("[::1]")
  })
})
