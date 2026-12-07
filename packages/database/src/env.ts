import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"

export const env = createEnv({
  server: {
    DATABASE_URL: z.string(),
    // Left unconstrained: a deploy that names its own stage must not fail validation here.
    NODE_ENV: z.string().optional(),
    // Set by every CI runner. Its value varies by vendor, so only its presence counts.
    CI: z.string().optional(),
  },

  runtimeEnv: process.env,
})
