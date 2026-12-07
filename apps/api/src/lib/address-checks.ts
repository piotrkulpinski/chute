import type { RejectReason } from "@chute/core/address-checks"
import { findEmailDomain, isEmailAddress, normalizeEmail } from "@chute/core/email"
import {
  getDisposableDomains,
  getMailHostChecks,
  saveMailHostCheck,
} from "@chute/database/address-checks"
import { getMatchedEmails } from "@chute/database/blocks"
import { processBatch, SECOND_MS } from "@underpin/utils"
import { env } from "../env"
import {
  getMailHostResolver,
  lookupMailHost,
  MAIL_HOST_TIMEOUT_MS,
  type MailHostResolver,
} from "./mail-hosts"

/**
 * The checks an address passes before a send or a new contact: a format a mail server accepts,
 * no block on the address or its domain, a domain off the disposable list, and a domain with a
 * mail server. Every workspace shares Chute's SES accounts and their reputation, so the checks run
 * centrally here, for every workspace alike.
 */

interface CheckAddressesOptions {
  /**
   * Whether to refuse a disposable email domain. Defaults to true. A transactional send to an
   * address the workspace delivered to before passes false: the check guards where an address
   * first enters Chute, and a known recipient keeps getting its account's mail.
   */
  checkDisposable?: boolean
  /**
   * How long every DNS lookup of one check may take together. A domain not looked up by then
   * passes, as a timeout does. Defaults to `LOOKUP_BUDGET_MS`.
   */
  lookupBudgetMs?: number
  /** Defaults to the one `MAIL_HOST_LOOKUP` picks. */
  resolver?: MailHostResolver
  /**
   * Whether to read and store DNS answers in `MailHostCheck`. Defaults to true with real DNS, and
   * false with the fake resolver, whose answers must never reach a real check.
   */
  cache?: boolean
}

/** How many DNS lookups run at once, so an import of many domains does not flood the resolver. */
const LOOKUP_CONCURRENCY = 20

/**
 * How long the lookups of one check may take together, so an import of thousands of new domains
 * ends well inside its request's time limit. One slow domain still ends after its own timeout.
 */
const LOOKUP_BUDGET_MS = 20 * SECOND_MS

interface MailHostLookupOptions {
  resolver: MailHostResolver
  cache: boolean
  budgetMs: number
}

/**
 * The domains among these whose DNS says they take no mail. A stored answer younger than a day
 * stands for DNS. A lookup that timed out or failed counts as having a mail server and is not
 * stored, so the next check asks again, and so does a domain left once the budget ran out.
 */
async function getDomainsWithoutMailHost(
  domains: readonly string[],
  { resolver, cache, budgetMs }: MailHostLookupOptions,
) {
  const deadline = Date.now() + budgetMs
  const known = cache ? await getMailHostChecks(domains) : new Map<string, boolean>()
  const missing = new Set(domains.filter(domain => known.get(domain) === false))
  const unknown = domains.filter(domain => !known.has(domain))

  // One batch of every domain, so the pool keeps `LOOKUP_CONCURRENCY` lookups running throughout.
  const options = { batchSize: unknown.length, concurrency: LOOKUP_CONCURRENCY }
  await processBatch(
    unknown,
    async domain => {
      const timeLeft = deadline - Date.now()
      if (timeLeft <= 0) return

      const lookup = await lookupMailHost(
        domain,
        resolver,
        Math.min(timeLeft, MAIL_HOST_TIMEOUT_MS),
      )
      if (lookup === "unknown") return

      if (lookup === "missing") missing.add(domain)
      if (cache) await saveMailHostCheck(domain, lookup === "found")
    },
    options,
  )

  return missing
}

/**
 * Checks each address and answers the refused ones, normalized, with the first reason that
 * applies: `invalid_format`, `blocked`, `disposable`, then `no_mail_host`. An allow on the address
 * or its domain passes the disposable check, and a block still wins over it. An address missing
 * from the answer passes. Each domain is looked up once, however many addresses share it.
 */
export async function checkAddresses(
  emails: readonly string[],
  {
    checkDisposable = true,
    lookupBudgetMs = LOOKUP_BUDGET_MS,
    resolver = getMailHostResolver(),
    cache = env.MAIL_HOST_LOOKUP === "dns",
  }: CheckAddressesOptions = {},
) {
  const rejected = new Map<string, RejectReason>()
  const valid: string[] = []

  for (const email of new Set(emails.map(normalizeEmail))) {
    if (isEmailAddress(email)) valid.push(email)
    else rejected.set(email, "invalid_format")
  }

  for (const email of await getMatchedEmails("block", valid)) rejected.set(email, "blocked")

  function getUncheckedDomains() {
    const unchecked = valid.filter(email => !rejected.has(email))
    return [...new Set(unchecked.flatMap(email => findEmailDomain(email) ?? []))]
  }

  // Refuses each address still unrefused on one of the domains, except those in `passed`.
  function rejectOnDomains(domains: Set<string>, reason: RejectReason, passed = new Set<string>()) {
    for (const email of valid) {
      const domain = findEmailDomain(email)
      if (rejected.has(email) || passed.has(email) || domain === undefined) continue
      if (domains.has(domain)) rejected.set(email, reason)
    }
  }

  if (checkDisposable) {
    const [allowed, disposable] = await Promise.all([
      getMatchedEmails("allow", valid),
      getDisposableDomains(getUncheckedDomains()),
    ])
    rejectOnDomains(disposable, "disposable", allowed)
  }

  const withoutMailHost = await getDomainsWithoutMailHost(getUncheckedDomains(), {
    resolver,
    cache,
    budgetMs: lookupBudgetMs,
  })
  rejectOnDomains(withoutMailHost, "no_mail_host")

  return rejected
}

/** Why the checks refuse the address, or undefined when it passes. */
export async function findRejectReason(email: string, options: CheckAddressesOptions = {}) {
  const rejected = await checkAddresses([email], options)
  return rejected.get(normalizeEmail(email))
}
