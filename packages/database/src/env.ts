import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"

export const env = createEnv({
  server: {
    // Schema generation and static analysis run without a database.
    DATABASE_URL: z.string().min(1).optional(),
    // Left unconstrained: a deploy that names its own stage must not fail validation here.
    NODE_ENV: z.string().optional(),
    // Set by every CI runner. Its value varies by vendor, so only its presence counts.
    CI: z.string().optional(),
  },

  runtimeEnv: process.env,
})

export function getDatabaseUrl() {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required to connect to Postgres")
  return env.DATABASE_URL
}
