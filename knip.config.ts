import { defineKnipConfig } from "@underpin/config/knip"

export default defineKnipConfig({
  // Internal packages: an export nothing imports is dead, even when the package's `exports` map
  // lists its file.
  internalPackages: ["packages/core", "packages/layouts"],
  workspaces: {
    "packages/database": {
      // Imported by the generated Prisma client, which is gitignored.
      ignoreDependencies: ["@prisma/client"],
    },
  },
})
