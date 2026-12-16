import { findWorkspaceSenderDomain } from "@chute/core/workspaces"
import { listWorkspaces, saveWorkspaceFavicon } from "@chute/database/workspaces"
import { type FaviconProvider, googleProvider } from "@underpin/favicon"
import { HOUR_SECONDS, withTimeout } from "@underpin/utils"
import { parse } from "tldts"
import { z } from "zod"
import { env } from "../env"
import { defineJob, enqueue, isStoppingJobs } from "../lib/jobs"

const LOOKUP_TIMEOUT_MS = 2500

const PROVIDER: FaviconProvider =
  env.NODE_ENV === "test"
    ? { name: "fake", find: async () => null }
    : googleProvider({ timeout: LOOKUP_TIMEOUT_MS })

/** A sending subdomain may have no site of its own. Never borrow a shared host's icon. */
async function findSenderIcon(host: string, provider: FaviconProvider) {
  const { domain, isIcann, isPrivate } = parse(host, { allowPrivateDomains: true })
  // Keep local and reserved names out of the external favicon service.
  if (!domain || !(isIcann || isPrivate)) return

  // Both attempts share one deadline so a slow provider cannot hold up sender settings twice.
  const signal = AbortSignal.timeout(LOOKUP_TIMEOUT_MS)
  for (const candidate of new Set([host, domain])) {
    const icon = await provider.find(candidate, signal).catch(() => null)
    if (icon) return icon
  }

  return
}

/** Uploads hide the automatic icon. Removing an upload can reuse a matching favicon. */
export async function fillWorkspaceFavicon(
  workspace: Awaited<ReturnType<typeof listWorkspaces>>[number],
  provider = PROVIDER,
) {
  const domain = findWorkspaceSenderDomain(workspace)
  if (domain === workspace.faviconDomain) return workspace

  if (domain && !workspace.iconHash) {
    // A DNS lookup can outlive the provider’s abort signal.
    const icon = await withTimeout(findSenderIcon(domain, provider), LOOKUP_TIMEOUT_MS).catch(
      () => null,
    )
    if (icon) return await saveWorkspaceFavicon(workspace, { domain, body: icon.body })
  }
  if (workspace.faviconDomain) return await saveWorkspaceFavicon(workspace, null)
  return workspace
}

// The daily run retries misses and picks up senders created outside the settings page.
const fillWorkspaceFaviconsJob = defineJob({
  name: "workspaces.fill-favicons",
  input: z.object({}),
  retry: { retryLimit: 2, retryDelay: HOUR_SECONDS, retryBackoff: false, expireInSeconds: 600 },
  schedule: "45 4 * * *",
  handler: async () => {
    for (const workspace of await listWorkspaces()) {
      if (isStoppingJobs()) return
      await fillWorkspaceFavicon(workspace)
    }
  },
})

/** Backfills existing workspaces on startup, once across API processes. */
export async function enqueueWorkspaceFavicons() {
  await enqueue(
    fillWorkspaceFaviconsJob,
    {},
    { singletonKey: "startup", singletonSeconds: HOUR_SECONDS },
  )
}
