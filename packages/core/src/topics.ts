/**
 * The rules for topics and subscriptions that every surface shares: what a topic key looks like
 * and whether a contact counts as subscribed to a topic. Every send that names a topic, and every
 * screen that shows a contact's subscriptions, resolves it here, so the two never disagree.
 */

/** What a topic carries: marketing email, or notifications an app sends a user. */
export type TopicKind = "marketing" | "notification"

type SubscriptionStatus = "subscribed" | "unsubscribed"

/** The parts of a topic, a subscription row and a contact that decide whether a send goes out. */
export interface SubscriptionState {
  /** The topic's default for a contact without a row. */
  defaultSubscribed: boolean
  /** The contact's row for the topic. Undefined when it has none. */
  status?: SubscriptionStatus
  /** The contact's own status. Undefined when the address has no contact. */
  contactStatus?: string
}

// Lowercase words of letters and digits, joined by single hyphens or underscores.
const KEY_PATTERN = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/

export const TOPIC_KEY_MAX_LENGTH = 64

/** What a valid topic key is, as a form or an API refusal says it. */
export const TOPIC_KEY_RULE =
  "Use up to 64 lowercase letters and digits, starting with a letter, in words joined by hyphens or underscores."

/**
 * The contact statuses that block every topic. A query that decides subscriptions in SQL reads
 * this list, so it agrees with `hasOptedOut`.
 */
export const OPTED_OUT_CONTACT_STATUSES = ["unsubscribed", "complained"] as const

const BLOCKING_CONTACT_STATUSES = new Set<string>(OPTED_OUT_CONTACT_STATUSES)

/**
 * Whether a contact's status blocks every topic: the person reported an email as spam or
 * unsubscribed from everything. Only the contact can lift it, by opting in again.
 */
export function hasOptedOut(contactStatus: string) {
  return BLOCKING_CONTACT_STATUSES.has(contactStatus)
}

/** Whether a string is a valid topic key, such as `newsletter` or `comment-replies`. */
export function isTopicKey(value: string) {
  return value.length <= TOPIC_KEY_MAX_LENGTH && KEY_PATTERN.test(value)
}

/**
 * Whether a contact counts as subscribed to a topic. A contact that unsubscribed from everything
 * or complained is never subscribed. Otherwise its row decides, and without a row the topic's
 * default does: a default-on topic counts as subscribed, an opt-in topic does not.
 */
export function isSubscribed({ defaultSubscribed, status, contactStatus }: SubscriptionState) {
  if (contactStatus !== undefined && hasOptedOut(contactStatus)) return false
  if (status !== undefined) return status === "subscribed"

  return defaultSubscribed
}
