#!/bin/sh
# Applies the committed migrations, then starts the API. Bun runs the API directly: Turborepo's
# strict env mode would hide the container's variables from it.
set -e

echo "==> Applying Postgres migrations (prisma migrate deploy)"
bun run db:deploy

echo "==> Starting the API"
exec bun apps/api/src/index.ts
