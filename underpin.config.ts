import type { UnderpinConfig } from "@underpin/checks"

/** Settings for the Underpin tools. `checks` holds the checks `bun run lint:checks` runs. */
export default {
  checks: {
    comments: {
      exclude: ["**/*.gen.ts"],
    },
    names: {},
    // The modules the API image runs: the server and the Prisma config its boot migration reads.
    // The image build runs this check against its production install.
    imports: {
      entries: ["apps/api/src/index.ts", "packages/database/prisma.config.ts"],
    },
  },
} satisfies UnderpinConfig
