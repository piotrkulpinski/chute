import { getParentDomains } from "@underpin/utils"
import { isDomainName, isEmailAddress, normalizeEmail } from "./email"

/**
 * The checks every address passes before Chute sends to it or stores it as a contact: a format a
 * mail server accepts, a domain with a mail host, a domain that hands out lasting addresses, and
 * no block on the address or its domain. Every workspace sends through one SES account, so one bad
 * address costs every app's reputation.
 */

/** Why Chute refuses an address, in the order the checks run. */
export const REJECT_REASONS = ["invalid_format", "blocked", "disposable", "no_mail_host"] as const

export type RejectReason = (typeof REJECT_REASONS)[number]

/** What a block covers: one address, or a domain with every subdomain under it. */
export type BlockKind = "address" | "domain"

const REJECT_REASON_TEXT: Record<RejectReason, string> = {
  invalid_format: "The address is not one a mail server accepts.",
  blocked: "The address or its domain is blocked for every workspace.",
  disposable: "The address is on a disposable email domain.",
  no_mail_host: "The address's domain has no mail server.",
}

/** What a block's value must look like, for an input that refuses it. */
export const BLOCK_VALUE_RULE: Record<BlockKind, string> = {
  address: "Enter an email address, such as jane@example.com.",
  domain: "Enter a domain without the @, such as example.com.",
}

/** The sentence a person reads for a reason, such as on a failed message. */
export function formatRejectReason(reason: RejectReason) {
  return REJECT_REASON_TEXT[reason]
}

/** Whether a list naming these domains covers the domain: itself, or a parent of it. */
export function isDomainListed(domain: string, listed: ReadonlySet<string>) {
  return getParentDomains(domain).some(candidate => listed.has(candidate))
}

/** A block's value in its stored form, or undefined when it is no address or domain of its kind. */
export function parseBlockValue(kind: BlockKind, value: string) {
  const normalized = normalizeEmail(value)

  if (kind === "address") return isEmailAddress(normalized) ? normalized : undefined
  return isDomainName(normalized) ? normalized : undefined
}
