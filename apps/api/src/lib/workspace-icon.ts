import { findWorkspaceIcon } from "@chute/database/workspaces"
import { type FaviconProvider, findImageType, googleProvider } from "@underpin/favicon"
import { DAY_SECONDS, withTimeout } from "@underpin/utils"
import { parse } from "tldts"
import { env } from "../env"

const LOOKUP_TIMEOUT_MS = 2500
const PROVIDER: FaviconProvider =
  env.NODE_ENV === "test"
    ? { name: "fake", find: async () => null }
    : googleProvider({ timeout: LOOKUP_TIMEOUT_MS })

/** A sender subdomain may have no site of its own. Never borrow a shared host's icon. */
export async function fetchWorkspaceFavicon(host: string | undefined, provider = PROVIDER) {
  if (!host) return null
  const { domain, isIcann, isPrivate } = parse(host, { allowPrivateDomains: true })
  if (!domain || !(isIcann || isPrivate)) return null

  // Both attempts share one deadline, including DNS lookups that can outlive an abort.
  const deadline = Date.now() + LOOKUP_TIMEOUT_MS
  for (const candidate of new Set([host, domain])) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    const icon = await withTimeout(provider.find(candidate), remaining).catch(() => null)
    if (icon) return new Uint8Array(icon.body)
  }
  return null
}

export async function serveWorkspaceIcon(id: string, version: string | undefined) {
  const workspace = await findWorkspaceIcon(id)
  if (!workspace || version !== String(workspace.updatedAt.getTime())) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } })
  }

  const body = workspace.icon ?? workspace.favicon
  const contentType = body && findImageType(body)
  const headers = { "Cache-Control": `private, max-age=${365 * DAY_SECONDS}, immutable` }
  if (!body || !contentType) return new Response(null, { status: 204, headers })

  return new Response(body, {
    headers: {
      ...headers,
      "Content-Type": contentType,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
