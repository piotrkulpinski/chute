import { findWorkspaceIconVersion } from "@chute/core/workspaces"
import { findWorkspaceIcon } from "@chute/database/workspaces"
import { findImageType } from "@underpin/favicon"
import { DAY_SECONDS } from "@underpin/utils"

export async function serveWorkspaceIcon(id: string, version: string | undefined) {
  const workspace = await findWorkspaceIcon(id)
  const body = workspace?.icon ?? workspace?.favicon
  const contentType = body && findImageType(body)
  if (
    !workspace ||
    !body ||
    !contentType ||
    !version ||
    version !== findWorkspaceIconVersion(workspace)
  ) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } })
  }

  return new Response(body, {
    headers: {
      "Content-Type": contentType,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": `private, max-age=${DAY_SECONDS}`,
    },
  })
}
