import { getParentDomains } from "@underpin/utils"
import { isDomainName, isEmailAddress, normalizeEmail } from "./email"

// Workspaces share each stream's SES account, so a bad address can hurt other senders.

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

export const BLOCK_VALUE_RULE: Record<BlockKind, string> = {
  address: "Enter an email address, such as jane@example.com.",
  domain: "Enter a domain without the @, such as example.com.",
}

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
