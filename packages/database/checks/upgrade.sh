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
# Drizzle Kit cannot specify which column of a composite key to clear on deletion.
bun run drizzle-kit export --dialect postgresql --schema ./src/schema.ts |
  sed -E 's/(FOREIGN KEY \("workspace_id","([a-z_]+)"\).* ON DELETE set null)/\1 ("\2")/g' |
  query "$reference"

# Replay the archived SQL, including the migration that made hard bounces account-wide.
for migration in legacy/*/migration.sql; do
  if [[ "$migration" == legacy/*_address_checks_and_blocks/* ]]; then
    query "$upgrade" -f checks/recipients.sql
  fi
  query "$upgrade" -f "$migration"
done
query "$upgrade" -f checks/legacy.sql
# A legacy link to another workspace must fail without leaving any renamed tables behind.
query "$upgrade" -c "UPDATE \"Consent\" SET \"contactId\" = 'ct_b'"
test "$(query "$upgrade" -f checks/preflight.sql)" = 'Consent.contactId|1'
if DATABASE_URL="$upgrade" bun run db:deploy > "$scratch/failed" 2>&1; then
  echo 'Invalid workspace link survived migration' >&2
  exit 1
fi
query "$upgrade" -c "UPDATE \"Consent\" SET \"contactId\" = 'ct_a'"
query "$upgrade" -f checks/preflight.sql > "$scratch/violations"
test ! -s "$scratch/violations"
PGOPTIONS='-c timezone=America/New_York' DATABASE_URL="$upgrade" bun run db:deploy
DATABASE_URL="$upgrade" bun run db:deploy
query "$upgrade" -f checks/verify.sql

# Compare the actual tables, including constraints and indexes, with the TypeScript schema.
query "$reference" -f checks/catalog.sql > "$scratch/expected"
for database in "$DATABASE_URL" "$upgrade"; do
  query "$database" -f checks/catalog.sql > "$scratch/actual"
  diff -u "$scratch/expected" "$scratch/actual"
done
