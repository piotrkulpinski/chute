import baseConfig from "@underpin/config/oxlint-tanstack"
import { defineConfig } from "oxlint"

// `@chute/core` sits below every other package, so a workspace package or a path out of its own
// folder would turn the dependency direction around.
const CORE_INTERNAL = {
  group: ["@chute/*", "../**"],
  message: "@chute/core imports no workspace package; move the shared code into core",
}

// Server code would follow the business rules into the browser bundle that imports them.
const CORE_SERVER = {
  group: ["node:*", "bun", "bun:*"],
  message: "@chute/core holds no server code",
}

export default defineConfig({
  extends: [baseConfig],
  // The base config's plugins plus `node`; listing plugins replaces the inherited set.
  plugins: ["react", "unicorn", "typescript", "oxc", "import", "jsx-a11y", "node"],
  // `ignorePatterns` is not inherited through `extends`, so it is repeated here.
  ignorePatterns: ["**/*.gen.ts", "**/generated/**"],
  // Type-aware, so a Promise interpolated into a template string is an error rather than
  // "[object Promise]" in the output.
  options: { typeAware: true },
  rules: {
    "typescript/restrict-template-expressions": "error",
    // A fire-and-forget promise is written `void promise`, so a dropped `await` shows up.
    "typescript/no-floating-promises": "error",
    "typescript/await-thenable": "error",
    "typescript/no-redundant-type-constituents": "error",
    // A `<button>` without a `type` submits the form it sits in.
    "react/button-has-type": "error",
    // A cycle makes import order decide which module sees the other half-initialised.
    "import/no-cycle": "error",
    // Configuration is read and validated once, in a package's env.ts.
    "node/no-process-env": "error",
    // `||` only where an empty string or zero must fall back too, with a comment and a disable.
    "typescript/prefer-nullish-coalescing": "error",
    // A missing value is narrowed or thrown on with a message, never asserted away.
    "typescript/no-non-null-assertion": "error",
    // A function typed `| undefined` ends in a bare `return`.
    "unicorn/no-useless-undefined": [
      "error",
      { checkArguments: false, checkArrowFunctionBody: false },
    ],
    // Names are full words.
    "id-denylist": [
      "error",
      "err",
      "res",
      "req",
      "ctx",
      "opts",
      "prev",
      "inv",
      "col",
      "idx",
      "evt",
      "cb",
    ],
  },
  overrides: [
    {
      // The env modules validate `process.env`; a config file reads it before they load.
      files: ["**/env.ts", "**/*.config.ts"],
      rules: { "node/no-process-env": "off" },
    },
    {
      // Only `apps/web` has the `~/*` alias; everywhere else relative imports are correct.
      files: ["packages/**", "apps/api/**"],
      rules: { "no-restricted-imports": "off" },
    },
    {
      // Every surface imports `@chute/core`, so it imports no workspace package and no server
      // code. Must stay after the override above, which turns the rule off for `packages/`.
      files: ["packages/core/**"],
      rules: {
        "no-restricted-imports": ["error", { patterns: [CORE_INTERNAL, CORE_SERVER] }],
      },
    },
    {
      // A test runs under Bun: it imports `bun:test`.
      files: ["packages/core/**/*.test.ts"],
      rules: { "no-restricted-imports": ["error", { patterns: [CORE_INTERNAL] }] },
    },
    {
      // The web app types its API client from the router. The import is type-only, so no
      // server code reaches the bundle, and no package exports the router for it.
      files: ["apps/web/src/lib/api-contract.ts"],
      rules: { "no-restricted-imports": "off" },
    },
    {
      // `bun:test`'s `test()` and `describe()` return promises the runner awaits itself.
      files: ["**/*.test.ts", "**/*.test.tsx"],
      rules: { "typescript/no-floating-promises": "off" },
    },
  ],
})
