import type { SQL } from "drizzle-orm"
import type { PgTable, PgInsertValue } from "drizzle-orm/pg-core"
import { db, requireRow } from "./index"

export async function insertTestRow<Table extends PgTable>(
  table: Table,
  values: PgInsertValue<Table>,
) {
  const rows = await db.insert(table).values(values).returning()
  // For a generic table Drizzle also infers the result of an insert without RETURNING.
  if ("rows" in rows) throw new Error("Expected an inserted row")
  return requireRow(rows)
}

export async function getTestRow<Table extends PgTable>(table: Table, where: SQL | undefined) {
  if (!where) throw new Error("Expected a test row filter")
  return requireRow(await db.select().from(table).where(where).limit(1))
}
