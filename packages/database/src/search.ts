/** Escapes the characters `LIKE` reads as wildcards, so `a_b%` matches only itself. */
export function escapeLikePattern(term: string) {
  return term.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")
}
