import { and, defineRelations, eq } from "drizzle-orm"
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { Pool } from "pg"
import { env, getDatabaseUrl } from "./env"
import { events, messages } from "./schema"

export interface WorkspaceRecordKey {
  workspaceId: string
  id: string
}

interface WorkspaceTable {
  workspaceId: AnyPgColumn<{ data: string }>
  id: AnyPgColumn<{ data: string }>
}

export type DatabaseClient = NodePgDatabase<typeof RELATIONS>
export type Transaction = Parameters<Parameters<DatabaseClient["transaction"]>[0]>[0]

declare global {
  var chutePool: Pool | undefined
}

const RELATIONS = defineRelations({ messages, events }, relations => ({
  messages: {
    events: relations.many.events({
      from: [relations.messages.workspaceId, relations.messages.id],
      to: [relations.events.workspaceId, relations.events.messageId],
    }),
  },
}))

// Bun reloads modules in the same process during development. Reuse its connections.
export const pool =
  globalThis.chutePool ??
  new Pool({
    connectionString: getDatabaseUrl(),
    idleTimeoutMillis: 60_000,
  })
if (env.NODE_ENV === "development") globalThis.chutePool = pool

export const db = drizzle({ client: pool, relations: RELATIONS })

export function matchesWorkspaceRecord(
  table: WorkspaceTable,
  { workspaceId, id }: WorkspaceRecordKey,
) {
  return and(eq(table.workspaceId, workspaceId), eq(table.id, id))
}

/** A write or lookup that must return a row to satisfy the caller's contract. */
export function requireRow<T>(rows: T[]): T {
  const [row] = rows
  if (row === undefined) throw new Error("Expected a database row")
  return row
}
