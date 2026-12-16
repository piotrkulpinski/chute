# The Chute image: the API, the MCP server, the workers and the built web app in one Bun process.
# Build from the repository root with `docker build -f apps/api/Dockerfile .`.
#
# The file has no `# syntax=` line, so BuildKit parses it with its built-in Dockerfile frontend.
# `COPY --parents` and `--exclude` work there with BuildKit 0.33, the version that builds this
# image locally. A pinned `docker/dockerfile` frontend would let an older builder run them too,
# but fetching that frontend is an image pull, which a machine without registry access cannot do.
#
# BUN_IMAGE names the base of every stage. A machine that cannot pull images builds against a
# local image with Bun 1.4.5 on glibc by passing `--build-arg BUN_IMAGE=<tag>`.
ARG BUN_IMAGE=oven/bun:1.4.5-slim

FROM ${BUN_IMAGE} AS deps
WORKDIR /app

# --parents keeps the directory structure, so one COPY brings in every workspace manifest and a
# newly added workspace cannot be forgotten here. A frozen install fails outright on a workspace
# the lockfile knows and the image is missing.
COPY --parents package.json bun.lock apps/*/package.json packages/*/package.json ./

# Cache dependencies separately from the source.
RUN --mount=type=cache,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --ignore-scripts

COPY . .

# The API serves the web app from apps/web/dist, so one image covers both.
RUN bun run --filter web build

# The runtime dependencies of the API alone: no dev dependency and nothing the web app needs at
# build time.
FROM ${BUN_IMAGE} AS prod-deps
WORKDIR /app
COPY --parents package.json bun.lock apps/*/package.json packages/*/package.json ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --ignore-scripts --production --filter api

# Resolves every import the API and its boot steps can reach, against the files the runner gets,
# without running any module. A package a workspace imports but does not declare then fails the
# build instead of the boot. It reads `checks.imports` in `underpin.config.ts`. The production
# install holds no dev dependency, so the CLI comes from npm at the exact version bun.lock
# resolved. Nothing this stage downloads reaches the image: the runner copies only the marker,
# which also makes the build run this stage.
FROM prod-deps AS import-check
COPY --from=deps --exclude=**/node_modules /app /app
RUN --mount=type=cache,target=/root/.bun/install/cache \
  package=$(bun -e 'console.log(Bun.JSONC.parse(await Bun.file("bun.lock").text()).packages["@underpin/checks"][0])') && \
  bunx --package "$package" underpin-checks imports && \
  touch /imports-checked

FROM ${BUN_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=import-check /imports-checked /tmp/imports-checked
COPY --from=prod-deps /app /app
COPY --from=deps --exclude=**/node_modules /app /app

COPY apps/api/docker-entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

USER bun

ENV API_PORT=3000
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
