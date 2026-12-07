import path from "node:path"
import dotenv from "dotenv"
import { defineConfig } from "prisma/config"

// Load .env from the monorepo root.
dotenv.config({ path: path.resolve(import.meta.dirname, "../../.env"), quiet: true })

export default defineConfig({
  schema: path.join("prisma"),

  migrations: {
    path: path.join("prisma", "migrations"),
  },

  datasource: {
    // Only commands that connect (migrate, studio) need a real URL. `prisma generate` runs on
    // install, in CI and in image builds without one, so a placeholder stands in.
    url: process.env.DATABASE_URL ?? "postgresql://placeholder",
  },
})
