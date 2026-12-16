import { expect, test } from "bun:test"
import { DrizzleQueryError } from "drizzle-orm"
import { isUniqueViolation, redactQueryError } from "./errors"

test("keeps the database error code without logging the query, values or driver details", () => {
  const address = `reader-${crypto.randomUUID()}@example.com`
  const cause = Object.assign(new Error(address), { code: "23505" })
  const error = new DrizzleQueryError("insert into contacts", [address], cause)
  expect(isUniqueViolation(error)).toBe(true)
  expect(redactQueryError(error)).toEqual(new Error("Database query failed (SQLSTATE 23505)"))
  expect(Bun.inspect(redactQueryError(error))).not.toContain(address)
})
