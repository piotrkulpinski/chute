import { sql, type SQL } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"

/** Escapes the characters `LIKE` reads as wildcards, so `a_b%` matches only itself. */
export function escapeLikePattern(term: string) {
  return term.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")
}

/** Bind the whole list as one array so a large audience stays under PostgreSQL's parameter limit. */
export function matchesAnyText(
  column: AnyPgColumn<{ data: string }> | SQL<string>,
  values: readonly string[],
) {
  return sql`${column} = ANY(${sql.param(values)}::text[])`
}
