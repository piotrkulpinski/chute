import { describe, expect, test } from "bun:test"
import { Prisma } from "./generated/client/client"
import { generateId } from "./ids"

describe("generateId", () => {
  test("prefixes an id with its model's prefix", () => {
    expect(generateId("Workspace")).toMatch(/^ws_[0-9a-km-z]{21}$/)
    expect(generateId("ApiKey")).toMatch(/^key_[0-9a-km-z]{21}$/)
  })

  test("returns undefined for an unknown model", () => {
    expect(generateId("Unknown")).toBeUndefined()
  })

  test("never repeats an id", () => {
    expect(generateId("Message")).not.toBe(generateId("Message"))
  })

  test("gives every model a distinct prefix", () => {
    const prefixes = Object.values(Prisma.ModelName).map(model => generateId(model)?.split("_")[0])

    expect(prefixes).not.toContain(undefined)
    expect(new Set(prefixes).size).toBe(prefixes.length)
  })
})
