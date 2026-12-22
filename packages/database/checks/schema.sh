#!/usr/bin/env bash
# Run only against an isolated test cluster. The service disappears at the end of the job.
set -euo pipefail
cd "$(dirname "$0")/.."
base="${DATABASE_URL%/*}"
reference="$base/reference_$$"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

function query() {
  psql -X -v ON_ERROR_STOP=1 -qAt "$@"
}

bun run drizzle-kit check
query "$DATABASE_URL" -c "CREATE DATABASE reference_$$"
# Drizzle Kit cannot specify which column of a composite key to clear on deletion.
bun run drizzle-kit export --dialect postgresql --schema ./src/schema.ts |
  sed -E 's/(FOREIGN KEY \("workspace_id","([a-z_]+)"\).* ON DELETE SET NULL)/\1 ("\2")/g' |
  query "$reference"

query "$reference" -f checks/catalog.sql > "$scratch/expected"
query "$DATABASE_URL" -f checks/catalog.sql > "$scratch/actual"
diff -u "$scratch/expected" "$scratch/actual"
