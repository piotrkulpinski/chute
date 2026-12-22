import { describe, expect, test } from "bun:test"
import { is, Table } from "drizzle-orm"
import { generateId } from "./ids"

describe("generateId", () => {
  test("keeps the public prefixes", () => {
    expect(generateId("Workspace")).toMatch(/^ws_[0-9a-km-z]{21}$/)
    expect(generateId("ApiKey")).toMatch(/^key_[0-9a-km-z]{21}$/)
  })

  test("never repeats an id", () => {
    expect(generateId("Message")).not.toBe(generateId("Message"))
  })

  test("gives every table a distinct prefix", async () => {
    const schema = await import("./schema")
    const prefixes = Object.values(schema).flatMap(table => {
      if (!is(table, Table)) return []
      const id = table.id.defaultFn?.()
      if (typeof id !== "string") throw new Error("Missing id default")
      expect(id).toMatch(/^[a-z]+_[0-9a-km-z]{21}$/)
      return [id.split("_")[0]]
    })
    expect(prefixes.length).toBeGreaterThan(0)
    expect(new Set(prefixes).size).toBe(prefixes.length)
  })
})
