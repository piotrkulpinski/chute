import { findWorkspaceIconVersion } from "@chute/core/workspaces"
import { findWorkspaceIcon } from "@chute/database/workspaces"
import { type FaviconProvider, findImageType, googleProvider } from "@underpin/favicon"
import { DAY_SECONDS, HOUR_SECONDS } from "@underpin/utils"
import { parse } from "tldts"

const PROVIDER = googleProvider({ timeout: 2500 })

/** A sending subdomain may have no site of its own. Never borrow a shared host's icon. */
async function findSenderIcon(host: string, provider: FaviconProvider) {
  const { domain, isIcann, isPrivate } = parse(host, { allowPrivateDomains: true })
  // Keep local and reserved names out of the external favicon service.
  if (!domain || !(isIcann || isPrivate)) return

  for (const candidate of new Set([host, domain])) {
    const icon = await provider.find(candidate).catch(() => null)
    if (icon) return icon
  }

  return
}

/** Only a stored sender can trigger a lookup. The query string just versions the browser cache. */
export async function serveWorkspaceIcon(
  id: string,
  version: string | undefined,
  provider = PROVIDER,
) {
  const workspace = await findWorkspaceIcon(id)
  if (!workspace || !version || version !== findWorkspaceIconVersion(workspace)) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } })
  }

  const image = workspace.icon
    ? { body: workspace.icon, contentType: findImageType(workspace.icon) }
    : await findSenderIcon(version, provider)

  if (!image?.contentType) {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": `private, max-age=${HOUR_SECONDS}` },
    })
  }

  return new Response(new Uint8Array(image.body), {
    headers: {
      "Content-Type": image.contentType,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": `private, max-age=${DAY_SECONDS}`,
    },
  })
}
