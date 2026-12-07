import { describe, expect, test } from "bun:test"
import { findSafeRedirect } from "~/lib/safe-redirect"

const ORIGIN = "http://localhost:6973"

describe("findSafeRedirect", () => {
  test("keeps a path on the app's origin, with its query and fragment", () => {
    expect(findSafeRedirect("/local/settings/api-keys?tab=1#keys", ORIGIN)).toBe(
      "/local/settings/api-keys?tab=1#keys",
    )
  })

  test("refuses a target that resolves to another host", () => {
    for (const target of ["//evil.com", "/\\evil.com", "/\t/evil.com", "https://evil.com"]) {
      expect(findSafeRedirect(target, ORIGIN)).toBeUndefined()
    }
  })

  test("refuses a target that is not a path", () => {
    expect(findSafeRedirect("javascript:alert(1)", ORIGIN)).toBeUndefined()
    expect(findSafeRedirect("settings", ORIGIN)).toBeUndefined()
  })
})
