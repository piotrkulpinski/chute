import { promises as dns } from "node:dns"
import { SECOND_MS, withTimeout } from "@underpin/utils"
import { env } from "../env"

/**
 * Whether a domain has a mail server, per RFC 5321: an MX record, or an A or AAAA record to fall
 * back on when it has no MX. A null MX (RFC 7505, one record with an empty host) says the domain
 * takes no mail. Only a definite answer counts: a timeout or a server failure is `unknown`, and a
 * send then goes ahead, since a slow DNS server must never stop real mail.
 */

/** What a lookup found. */
type MailHostLookup = "found" | "missing" | "unknown"

/** The DNS queries a lookup makes. `node:dns` fits, and a test passes its own answers. */
export interface MailHostResolver {
  resolveMx(domain: string): Promise<{ exchange: string; priority: number }[]>
  resolve4(domain: string): Promise<string[]>
  resolve6(domain: string): Promise<string[]>
}

/**
 * How long one lookup may take before it counts as `unknown`. An app's Chute transport waits 5
 * seconds for `POST /emails`, so the lookup ends well before that.
 */
export const MAIL_HOST_TIMEOUT_MS = 2 * SECOND_MS

// The codes for a name without records of the type asked: NXDOMAIN, or a name with other records.
// Bun answers ENOTFOUND for both, Node ENOTFOUND and ENODATA.
const NO_RECORD_CODES = new Set(["ENOTFOUND", "ENODATA"])

// A domain under the `.invalid` top-level domain, which RFC 2606 keeps from ever resolving.
const INVALID_DOMAIN_PATTERN = /(?:^|\.)invalid$/

function isNoRecordError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    NO_RECORD_CODES.has(error.code)
  )
}

function getNoRecordError() {
  return Object.assign(new Error("No record"), { code: "ENOTFOUND" })
}

/**
 * Answers as DNS would for a world where every domain has a mail server except those under
 * `.invalid`. The tests and `MAIL_HOST_LOOKUP=fake` use it, so they ask no DNS server.
 */
export const FAKE_MAIL_HOST_RESOLVER: MailHostResolver = {
  async resolveMx(domain) {
    if (INVALID_DOMAIN_PATTERN.test(domain)) throw getNoRecordError()
    return [{ exchange: `mx.${domain}`, priority: 10 }]
  },
  async resolve4() {
    throw getNoRecordError()
  },
  async resolve6() {
    throw getNoRecordError()
  },
}

/** Rejects without a DNS error code, so it counts as `unknown`, once the deadline passes. */
async function withDeadline<T>(query: Promise<T>, deadline: number) {
  return await withTimeout(query, Math.max(0, deadline - Date.now()))
}

/** Whether every MX record is the null MX, a host of `""` or `.`. */
function isNullMx(records: { exchange: string }[]) {
  return records.every(record => record.exchange === "" || record.exchange === ".")
}

/** What the A and AAAA records say once the domain turned out to have no MX record. */
async function lookupAddressFallback(
  domain: string,
  resolver: MailHostResolver,
  deadline: number,
): Promise<MailHostLookup> {
  const answers = await Promise.allSettled([
    withDeadline(resolver.resolve4(domain), deadline),
    withDeadline(resolver.resolve6(domain), deadline),
  ])

  if (answers.some(answer => answer.status === "fulfilled" && answer.value.length > 0)) {
    return "found"
  }

  const isDefinite = answers.every(
    answer => answer.status === "fulfilled" || isNoRecordError(answer.reason),
  )
  return isDefinite ? "missing" : "unknown"
}

/**
 * Looks the domain's mail server up in DNS: its MX records, then its A and AAAA records when it
 * has none. The whole lookup ends within `timeoutMs`.
 */
export async function lookupMailHost(
  domain: string,
  resolver: MailHostResolver = dns,
  timeoutMs = MAIL_HOST_TIMEOUT_MS,
): Promise<MailHostLookup> {
  const deadline = Date.now() + timeoutMs

  try {
    const records = await withDeadline(resolver.resolveMx(domain), deadline)
    if (records.length > 0) return isNullMx(records) ? "missing" : "found"
  } catch (error) {
    if (!isNoRecordError(error)) return "unknown"
  }

  return await lookupAddressFallback(domain, resolver, deadline)
}

/** The resolver `MAIL_HOST_LOOKUP` picks. */
export function getMailHostResolver(): MailHostResolver {
  return env.MAIL_HOST_LOOKUP === "fake" ? FAKE_MAIL_HOST_RESOLVER : dns
}
