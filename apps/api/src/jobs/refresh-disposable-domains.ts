import { isDomainName } from "@chute/core/email"
import { countDisposableDomains, replaceDisposableDomains } from "@chute/database/address-checks"
import { HOUR_MS, SECOND_MS } from "@underpin/utils"
import { z } from "zod"
import { env } from "../env"
import { defineJob, enqueue } from "../lib/jobs"

/**
 * Once a day, copies the public list of disposable email domains into `DisposableDomain`, which
 * every send and every new contact checks. A download that fails, or that holds far fewer domains
 * than the list ever has, throws and leaves the stored list as it is, so a broken refresh never
 * opens the check up.
 */

interface RefreshOptions {
  url?: string
  /** Defaults to the global `fetch`. A test passes its own. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /**
   * Stores the list. Defaults to `replaceDisposableDomains`. A test passes its own, since the
   * stored list is shared by every test and every worktree.
   */
  replace?: (domains: readonly string[]) => Promise<{ added: number; removed: number }>
}

/**
 * Fewer domains than this means a truncated or replaced file, not a real list, which held over
 * 100,000 domains when this check was written.
 */
export const MIN_DISPOSABLE_DOMAINS = 10_000

const DOWNLOAD_TIMEOUT_MS = 60 * SECOND_MS

/**
 * The domains in the list's text: one a line, lowercased. A blank line, a `#` comment or a line
 * that is no domain name is left out.
 */
export function parseDisposableDomains(text: string) {
  const domains = new Set<string>()

  for (const line of text.split("\n")) {
    const domain = line.trim().toLowerCase()
    if (domain !== "" && !domain.startsWith("#") && isDomainName(domain)) domains.add(domain)
  }

  return [...domains]
}

/** Downloads the list and stores it in place of the last one. Throws and keeps it on a failure. */
export async function refreshDisposableDomains({
  url = env.DISPOSABLE_DOMAINS_URL,
  fetch: fetchList = fetch,
  replace = replaceDisposableDomains,
}: RefreshOptions = {}) {
  const response = await fetchList(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!response.ok) {
    throw new Error(`The disposable domain list answered ${response.status}: kept the last list`)
  }

  const domains = parseDisposableDomains(await response.text())
  if (domains.length < MIN_DISPOSABLE_DOMAINS) {
    throw new Error(
      `The disposable domain list holds ${domains.length} domains, under ${MIN_DISPOSABLE_DOMAINS}: kept the last list`,
    )
  }

  const { added, removed } = await replace(domains)
  console.info(
    `Disposable domains refreshed: ${domains.length} listed, ${added} added, ${removed} removed`,
  )

  return { total: domains.length, added, removed }
}

// A failed run retries three times an hour apart. The stored list keeps working meanwhile.
const refreshDisposableDomainsJob = defineJob({
  name: "addresses.refresh-disposable-domains",
  input: z.object({}),
  retry: { retryLimit: 3, retryDelay: 3600, retryBackoff: false, expireInSeconds: 600 },
  schedule: "15 4 * * *",
  handler: async () => {
    await refreshDisposableDomains()
  },
})

/**
 * Queues a refresh when the stored list is empty, as on a fresh database, so the disposable check
 * works from the first deploy rather than from the next scheduled run. The singleton key and
 * window keep two API processes that start within the hour from both queuing one: on a standard
 * queue, pg-boss enforces a singleton key only together with `singletonSeconds`.
 */
export async function fillDisposableDomainsWhenEmpty() {
  if ((await countDisposableDomains()) > 0) return

  await enqueue(
    refreshDisposableDomainsJob,
    {},
    { singletonKey: "first-fill", singletonSeconds: HOUR_MS / SECOND_MS },
  )
}
