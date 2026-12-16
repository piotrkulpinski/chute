import { PrismaPg } from "@prisma/adapter-pg"
import { env } from "./env"
import { PrismaClient } from "./generated/client/client"
import { customIdExtension } from "./ids"

function createClient() {
  // An idle connection closes after a minute, not pg's default ten seconds: reopening one costs
  // 15 to 30 ms, which the first request after a short pause would pay.
  const adapter = new PrismaPg({ connectionString: env.DATABASE_URL, idleTimeoutMillis: 60_000 })
  // A workspace's token secret signs its links, so a query that answers a workspace never
  // carries it by accident. Only the image route needs the icon bytes.
  return new PrismaClient({
    adapter,
    omit: { workspace: { tokenSecret: true, icon: true, favicon: true } },
  }).$extends(customIdExtension)
}

// Bun's watch mode reloads modules in the same process, so the client is kept on `globalThis`
// in development rather than opening a new pool on every reload.
const globalForPrisma = globalThis as unknown as {
  prismaGlobal?: ReturnType<typeof createClient>
}

const db = globalForPrisma.prismaGlobal ?? createClient()

if (env.NODE_ENV === "development") globalForPrisma.prismaGlobal = db

/** A row named by its id, within the workspace that owns it. */
export interface WorkspaceRecordKey {
  workspaceId: string
  id: string
}

/** The client an interactive transaction hands its callback. */
export type Transaction = Omit<
  typeof db,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends"
>

export { db }
