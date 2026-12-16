import { expect, test } from "bun:test"
import { sql } from "drizzle-orm"
import { db } from "./index"
import { skipWithoutPostgres } from "./test-postgres"

test.skipIf(skipWithoutPostgres)("the client runs a query against Postgres", async () => {
  const { rows } = await db.execute<{ answer: number }>(sql`SELECT 1::int AS answer`)

  expect(rows).toEqual([{ answer: 1 }])
})
