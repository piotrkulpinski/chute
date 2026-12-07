/**
 * The path of a redirect target when it stays on `origin`, or undefined. The URL parser reads
 * the target as a browser would, so a protocol-relative form (`//evil.com`, `/\evil.com`, a tab
 * inside the slashes) resolves to its own host and is refused. Only the path, the query and the
 * fragment come back, never a host.
 */
export function findSafeRedirect(target: string, origin: string) {
  if (!target.startsWith("/")) return

  try {
    const url = new URL(target, origin)
    if (url.origin !== origin) return

    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return
  }
}
