#!/usr/bin/env bash
# Run only against an isolated test cluster. The service disappears at the end of the job.
set -euo pipefail
cd "$(dirname "$0")/.."
base="${DATABASE_URL%/*}"
upgrade="$base/upgrade_$$"
reference="$base/reference_$$"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

function query() {
  psql -X -v ON_ERROR_STOP=1 -qAt "$@"
}

query "$DATABASE_URL" -c "CREATE DATABASE upgrade_$$"
query "$DATABASE_URL" -c "CREATE DATABASE reference_$$"
bun run drizzle-kit export --dialect postgresql --schema ./src/schema.ts | query "$reference"

# Replay the archived SQL, including the migration that made hard bounces account-wide.
for migration in legacy/*/migration.sql; do
  if [[ "$migration" == legacy/*_address_checks_and_blocks/* ]]; then
    query "$upgrade" -f checks/recipients.sql
  fi
  query "$upgrade" -f "$migration"
done
query "$upgrade" -f checks/legacy.sql
PGOPTIONS='-c timezone=America/New_York' DATABASE_URL="$upgrade" bun run db:deploy
DATABASE_URL="$upgrade" bun run db:deploy
query "$upgrade" -f checks/verify.sql

# Compare the actual tables, including constraints and indexes, with the TypeScript schema.
query "$reference" -f checks/catalog.sql > "$scratch/expected"
for database in "$DATABASE_URL" "$upgrade"; do
  query "$database" -f checks/catalog.sql > "$scratch/actual"
  diff -u "$scratch/expected" "$scratch/actual"
done
