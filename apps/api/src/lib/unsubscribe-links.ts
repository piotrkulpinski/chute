import type { Stream } from "@chute/database/generated/client/enums"
import { findWorkspace, findWorkspaceTokenSecret } from "@chute/database/workspaces"
import { createUnsubscribeToken } from "./link-tokens"

/**
 * The unsubscribe link of an email sent for a topic: the URL that fills `{{unsubscribe_url}}`
 * in its bodies and the RFC 8058 headers that let a mail client unsubscribe in one click. Both
 * point at `/unsubscribe/<token>` on the domain of the message's stream: the marketing domain for
 * a marketing message, the public domain for a transactional one.
 */

/** What the link of a stored message needs of it. */
interface TopicMessage {
  stream: Stream
  workspaceId: string
  contactId: string | null
  topicId: string
}

/** The placeholder a body uses for its unsubscribe link, with or without inner spaces. */
const UNSUBSCRIBE_URL_PLACEHOLDER = /\{\{\s*unsubscribe_url\s*\}\}/g

/** Whether a body asks for an unsubscribe link. */
export function hasUnsubscribePlaceholder(body: string | undefined | null) {
  // A fresh pattern, since a global one keeps its position between `test` calls.
  return typeof body === "string" && new RegExp(UNSUBSCRIBE_URL_PLACEHOLDER.source).test(body)
}

/** A body with every `{{unsubscribe_url}}` replaced by the link. */
export function fillUnsubscribeUrl(body: string, url: string) {
  return body.replace(UNSUBSCRIBE_URL_PLACEHOLDER, url)
}

/** The unsubscribe page of a token on a workspace's domain. */
export function getUnsubscribeUrl(domain: string, token: string) {
  return `https://${domain}/unsubscribe/${token}`
}

/** The headers a mail client reads to offer one-click unsubscribe (RFC 2369 and RFC 8058). */
export function getUnsubscribeHeaders(url: string) {
  return {
    "List-Unsubscribe": `<${url}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  }
}

// What a message on each stream lacks when its workspace has no domain for the link.
const MISSING_DOMAIN_REASONS: Record<Stream, string> = {
  transactional:
    "The workspace has no public domain, which the unsubscribe link of a topic send needs.",
  marketing:
    "The workspace has no marketing domain, which the unsubscribe link of a marketing send needs.",
}

/**
 * The unsubscribe URL of a message sent for a topic, or why it has none: the workspace lost the
 * domain of the message's stream, or the contact the send was stored for was deleted since, in
 * which case the send must not go out.
 */
export async function getMessageUnsubscribeLink(
  message: TopicMessage,
): Promise<{ url: string } | { reason: string }> {
  if (message.contactId === null) return { reason: "The contact was deleted before the send." }

  const workspace = await findWorkspace(message.workspaceId)
  const domain =
    message.stream === "marketing" ? workspace?.marketingDomain : workspace?.publicDomain
  if (!domain) return { reason: MISSING_DOMAIN_REASONS[message.stream] }

  const secret = await findWorkspaceTokenSecret(message.workspaceId)
  if (secret === undefined) return { reason: "The workspace is gone." }

  const token = createUnsubscribeToken(secret, {
    contactId: message.contactId,
    topicId: message.topicId,
  })
  return { url: getUnsubscribeUrl(domain, token) }
}
