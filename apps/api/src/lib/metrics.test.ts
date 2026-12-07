import { describe, expect, test } from "bun:test"
import { formatMetrics, recordRequest } from "./metrics"

describe("recordRequest", () => {
  test("counts a method outside the HTTP set as OTHER", () => {
    recordRequest("BREW", 418)

    expect(formatMetrics()).toContain('chute_http_requests_total{method="OTHER",status="418"} 1')
    expect(formatMetrics()).not.toContain("BREW")
  })
})
