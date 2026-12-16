import { DrizzleQueryError } from "drizzle-orm"

/** Postgres reports a duplicate key as 23505, including inside a wrapped query error. */
export function isUniqueViolation(error: unknown): boolean {
  if (error instanceof DrizzleQueryError) return isUniqueViolation(error.cause)
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505"
}

/** Drizzle includes every bound value in the error message, including addresses and email bodies. */
export function redactQueryError(error: unknown) {
  if (!(error instanceof DrizzleQueryError)) return error
  const cause = error.cause
  if (
    cause instanceof Error &&
    "code" in cause &&
    typeof cause.code === "string" &&
    /^[A-Z0-9]{5}$/.test(cause.code)
  ) {
    return new Error(`Database query failed (SQLSTATE ${cause.code})`)
  }
  return new Error("Database query failed")
}
