import baseConfig from "@underpin/config/oxfmt"
import { defineConfig } from "oxfmt"

export default defineConfig({
  ...baseConfig,
  // The OpenAPI snapshot is compared byte for byte with what `bun run openapi:write` writes.
  ignorePatterns: ["*.{md,mdx}", "*.gen.ts", "apps/api/openapi.json"],
})
