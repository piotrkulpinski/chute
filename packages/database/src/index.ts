import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { Pool } from "pg"
import { env } from "./env"

// Bun reloads modules in the same process during development. Reuse its connections.
const globalForPool = globalThis as typeof globalThis & { chutePool?: Pool }
export const pool =
  globalForPool.chutePool ??
  new Pool({
    connectionString: env.DATABASE_URL,
    idleTimeoutMillis: 60_000,
  })
if (env.NODE_ENV === "development") globalForPool.chutePool = pool

export const db = drizzle(pool)

export interface WorkspaceRecordKey {
  workspaceId: string
  id: string
}

export type Transaction = NodePgDatabase

/** A write or lookup that must return a row to satisfy the caller's contract. */
export function requireRow<T>(rows: T[]): T {
  const [row] = rows
  if (row === undefined) throw new Error("Expected a database row")
  return row
}
