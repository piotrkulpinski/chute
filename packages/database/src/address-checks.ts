import { isDomainListed } from "@chute/core/address-checks"
import { chunk, DAY_MS, getParentDomains } from "@underpin/utils"
import { and, gt, inArray } from "drizzle-orm"
import { db } from "./index"
import { disposableDomains, mailHostChecks } from "./schema"
import { matchesAnyText } from "./search"

/**
 * The stored data the address checks read: the list of disposable email domains, and the cache of
 * DNS answers about each domain's mail host. Both are account-wide, so neither has a workspace.
 */

/** How many disposable domains one statement writes or deletes. */
const BATCH_SIZE = 5000

/** How long a mail host answer is trusted before DNS is asked again. */
export const MAIL_HOST_CHECK_TTL_MS = DAY_MS

/**
 * The domains among these that hand out throwaway addresses: listed themselves, or under a listed
 * parent, so `x.mailinator.com` counts as `mailinator.com` does. Expects lowercased domains.
 */
export async function getDisposableDomains(domains: readonly string[]) {
  if (domains.length === 0) return new Set<string>()

  const candidates = new Set(domains.flatMap(domain => getParentDomains(domain)))
  const listed = await db
    .select({ domain: disposableDomains.domain })
    .from(disposableDomains)
    .where(matchesAnyText(disposableDomains.domain, [...candidates]))
  const listedDomains = new Set(listed.map(row => row.domain))

  return new Set(domains.filter(domain => isDomainListed(domain, listedDomains)))
}

/** How many disposable domains the stored list holds. Zero before the first refresh. */
export async function countDisposableDomains() {
  return await db.$count(disposableDomains)
}

/**
 * Replaces the stored list with these domains in one transaction, writing only the difference,
 * so a check never reads a half-written list. Answers how many were added and removed.
 */
export async function replaceDisposableDomains(domains: readonly string[]) {
  const next = new Set(domains)

  return await db.transaction(async transaction => {
    const stored = await transaction
      .select({ domain: disposableDomains.domain })
      .from(disposableDomains)
    const current = new Set(stored.map(row => row.domain))
    const added = [...next].filter(domain => !current.has(domain))
    const removed = [...current].filter(domain => !next.has(domain))

    for (const batch of chunk(removed, BATCH_SIZE)) {
      await transaction.delete(disposableDomains).where(inArray(disposableDomains.domain, batch))
    }

    for (const batch of chunk(added, BATCH_SIZE)) {
      await transaction
        .insert(disposableDomains)
        .values(batch.map(domain => ({ domain })))
        .onConflictDoNothing()
    }

    return { added: added.length, removed: removed.length }
  })
}

/** The stored answers for these domains that are younger than `MAIL_HOST_CHECK_TTL_MS`. */
export async function getMailHostChecks(domains: readonly string[], now = new Date()) {
  if (domains.length === 0) return new Map<string, boolean>()

  const rows = await db
    .select({ domain: mailHostChecks.domain, hasMailHost: mailHostChecks.hasMailHost })
    .from(mailHostChecks)
    .where(
      and(
        matchesAnyText(mailHostChecks.domain, domains),
        gt(mailHostChecks.checkedAt, new Date(now.getTime() - MAIL_HOST_CHECK_TTL_MS)),
      ),
    )

  return new Map(rows.map(row => [row.domain, row.hasMailHost]))
}

/** Stores what DNS answered about a domain's mail host, replacing an older answer. */
export async function saveMailHostCheck(domain: string, hasMailHost: boolean, now = new Date()) {
  await db
    .insert(mailHostChecks)
    .values({ domain, hasMailHost, checkedAt: now })
    .onConflictDoUpdate({ target: mailHostChecks.domain, set: { hasMailHost, checkedAt: now } })
}
