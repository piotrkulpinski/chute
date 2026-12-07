import {
  type ContactPropertiesPatch,
  type ContactPropertyIssue,
  validateContactProperties,
} from "@chute/core/contact-properties"
import { normalizeEmail } from "@chute/core/email"
import { hasOptedOut, isSubscribed } from "@chute/core/topics"
import { DAY_MS, HOUR_MS } from "@underpin/utils"
import { isBlocked } from "./blocks"
import { listContactProperties } from "./contact-properties"
import {
  type Contact,
  CONTACT_SELECT,
  type ContactInput,
  type StoredContact,
  toContact,
} from "./contacts"
import { isUniqueViolation } from "./errors"
import { Prisma } from "./generated/client/client"
import type { ContactStatus } from "./generated/client/enums"
import { db, type Transaction } from "./index"
import { findSuppression } from "./suppression-checks"
import { writeSubscriptions } from "./topics"

/**
 * The queries for consent and double opt-in. A request through an app's form stores a `Consent`
 * row and leaves the contact's subscriptions alone: only the person, by confirming on the page
 * the confirmation email links to, subscribes the contact (`confirmConsent`).
 */

/** What the app reported about where the request came from. */
export interface ConsentEvidence {
  ipAddress?: string
  userAgent?: string
  pageUrl?: string
}

/** A topic a request names, checked to exist and not to be deleted. */
interface RequestedTopic {
  id: string
  key: string
  defaultSubscribed: boolean
}

interface RequestSubscriptionOptions {
  workspaceId: string
  /** The contact's fields, applied only when the request creates the contact. */
  contact: ContactInput
  topics: RequestedTopic[]
  evidence: ConsentEvidence
  /**
   * False subscribes the contact at once with consent method `api`, when nothing it chose
   * before stands in the way (`canSubscribeAtOnce`). Otherwise, and by default, the request
   * waits for its link.
   */
  doubleOptIn?: boolean
}

interface ConfirmConsentOptions {
  workspaceId: string
  consentId: string
  /** Whether the link's expiry has passed, which the token states and the caller checks. */
  isExpired: boolean
}

/**
 * What a request did. `suppressed`: the address is on the suppression list and nothing was
 * stored. `already_subscribed`: an active contact already gets every topic named, so no email
 * goes out. `subscribed`: a request without double opt-in subscribed the contact at once.
 * `pending_confirmation`: a consent row waits for its link. Its `emailedAt` is null when the
 * address is over its email limit, and then no email goes out.
 */
export type SubscriptionRequest =
  | { result: "suppressed" }
  | { result: "already_subscribed" | "subscribed"; contact: Contact }
  | {
      result: "pending_confirmation"
      contact: Contact
      consent: { id: string; requestedAt: Date; emailedAt: Date | null }
    }
  | { result: "refused"; issues: ContactPropertyIssue[] }

/** Why a request cannot be confirmed, which a check and a confirmation answer alike. */
type ConsentRefusal =
  | { result: "not_found" }
  | { result: "already_confirmed" }
  | { result: "expired" }
  | { result: "suppressed" }

/**
 * What a check of a confirmation link found. `pending`: confirming would go through, and the
 * address is the one the request was made for. Every other result is what `confirmConsent`
 * would answer.
 */
export type ConsentCheck = { result: "pending"; email: string } | ConsentRefusal

/** A request that may be confirmed, with its contact as it stands. */
interface PendingConsent {
  result: "pending"
  contactId: string
  topicKeys: string[]
  contact: { email: string; status: string }
}

/**
 * What a confirmation did. `not_found`: no request of the workspace has the id, or its contact
 * was deleted or now has another address. `already_confirmed`: the link was used before.
 * `expired`: the link is past its expiry. `suppressed`: the address was suppressed after the
 * request, and nothing changed.
 */
export type ConsentConfirmation =
  | { result: "confirmed"; contact: Contact; topicKeys: string[] }
  | ConsentRefusal

/**
 * How many confirmation emails one address may get while it confirms none, over each window.
 * Counted by address, whatever the topics, so a form submitted again and again, with any mix of
 * topics, mails a person once an hour and three times a week at most.
 */
const EMAIL_LIMITS = [
  { windowMs: HOUR_MS, max: 1 },
  { windowMs: 7 * DAY_MS, max: 3 },
] as const

/** Whether the address may get another confirmation email, read under the contact's lock. */
async function isUnderEmailLimit(
  transaction: Transaction,
  workspaceId: string,
  email: string,
  now: Date,
) {
  const longest = Math.max(...EMAIL_LIMITS.map(limit => limit.windowMs))
  const emailed = await transaction.consent.findMany({
    where: {
      workspaceId,
      email,
      method: "double_opt_in",
      confirmedAt: null,
      emailedAt: { gte: new Date(now.getTime() - longest) },
    },
    select: { emailedAt: true },
  })

  return EMAIL_LIMITS.every(({ windowMs, max }) => {
    const since = now.getTime() - windowMs
    const count = emailed.filter(consent => (consent.emailedAt?.getTime() ?? 0) >= since).length
    return count < max
  })
}

/**
 * Whether the workspace may not mail the address: a suppression of the workspace or an
 * account-wide one, or a block on the address or its domain.
 */
async function isSuppressed(transaction: Transaction, workspaceId: string, email: string) {
  const suppression = await findSuppression(workspaceId, email, transaction)
  return suppression !== undefined || (await isBlocked(email, transaction))
}

/** Whether an active contact already counts as subscribed to every topic named. */
async function isSubscribedToEvery(
  transaction: Transaction,
  contact: { id: string; status: ContactStatus },
  topics: RequestedTopic[],
) {
  if (contact.status !== "active") return false

  const rows = await transaction.subscription.findMany({
    where: { contactId: contact.id, topicId: { in: topics.map(topic => topic.id) } },
    select: { topicId: true, status: true },
  })
  const statuses = new Map(rows.map(row => [row.topicId, row.status]))

  return topics.every(topic =>
    isSubscribed({
      defaultSubscribed: topic.defaultSubscribed,
      status: statuses.get(topic.id),
      contactStatus: contact.status,
    }),
  )
}

/** The fields of a contact a request creates, from the input and its checked properties. */
function getNewContactData(
  workspaceId: string,
  email: string,
  input: ContactInput,
  properties: ContactPropertiesPatch,
) {
  return {
    workspaceId,
    email,
    firstName: input.firstName ?? null,
    lastName: input.lastName ?? null,
    properties: Object.fromEntries(Object.entries(properties).filter(entry => entry[1] !== null)),
    source: input.source,
  }
}

/**
 * Whether a request without double opt-in may subscribe the contact at once: the address has no
 * contact, or a `pending` or `active` one that never unsubscribed from a topic named. A contact
 * that opted out, of everything or of one of these topics, or that bounced, comes back only by
 * confirming: a form submission proves nothing about who typed the address.
 */
async function canSubscribeAtOnce(
  transaction: Transaction,
  contact: { id: string; status: ContactStatus } | null,
  topics: RequestedTopic[],
) {
  if (!contact) return true
  if (contact.status !== "active" && contact.status !== "pending") return false

  const optOuts = await transaction.subscription.count({
    where: {
      contactId: contact.id,
      topicId: { in: topics.map(topic => topic.id) },
      status: "unsubscribed",
    },
  })
  return optOuts === 0
}

/**
 * Subscribes the contact at once, as the app stated the person agreed: creates it `active` or
 * activates a `pending` one, records the consent as given now with method `api`, and subscribes
 * it to the topics named, with `api` as the source.
 */
async function writeImmediateSubscription(
  transaction: Transaction,
  existing: StoredContact | null,
  options: RequestSubscriptionOptions,
  properties: ContactPropertiesPatch,
): Promise<SubscriptionRequest> {
  const { workspaceId, contact: input, topics, evidence } = options
  const email = normalizeEmail(input.email)
  const contact = existing
    ? await transaction.contact.update({
        where: { id: existing.id },
        data: { status: "active" },
        select: CONTACT_SELECT,
      })
    : await transaction.contact.create({
        data: { ...getNewContactData(workspaceId, email, input, properties), status: "active" },
        select: CONTACT_SELECT,
      })

  const now = new Date()
  await transaction.consent.create({
    data: {
      workspaceId,
      contactId: contact.id,
      email,
      method: "api",
      topicKeys: topics.map(topic => topic.key),
      requestedAt: now,
      confirmedAt: now,
      ipAddress: evidence.ipAddress,
      userAgent: evidence.userAgent,
      pageUrl: evidence.pageUrl,
    },
  })
  await writeSubscriptions(transaction, {
    workspaceId,
    contactId: contact.id,
    changes: topics.map(topic => ({ topicId: topic.id, status: "subscribed" as const })),
    source: "api",
  })

  return { result: "subscribed", contact: toContact(contact) }
}

/**
 * One attempt at a request, inside a transaction that holds the contact's row, so a request and a
 * complaint or a confirmation for the same address apply one after the other.
 */
async function writeRequest(
  transaction: Transaction,
  options: RequestSubscriptionOptions,
  properties: ContactPropertiesPatch,
): Promise<SubscriptionRequest> {
  const { workspaceId, contact: input, topics, evidence } = options
  const email = normalizeEmail(input.email)

  await transaction.$queryRaw`
    SELECT 1 FROM "Contact" WHERE "workspaceId" = ${workspaceId} AND "email" = ${email} FOR UPDATE`

  // Checked first, so a request can never send a confirmation to a bounced or complaining address.
  if (await isSuppressed(transaction, workspaceId, email)) return { result: "suppressed" }

  let contact = await transaction.contact.findUnique({
    where: { workspaceId_email: { workspaceId, email } },
    select: CONTACT_SELECT,
  })

  if (contact && (await isSubscribedToEvery(transaction, contact, topics))) {
    return { result: "already_subscribed", contact: toContact(contact) }
  }

  if (options.doubleOptIn === false && (await canSubscribeAtOnce(transaction, contact, topics))) {
    return await writeImmediateSubscription(transaction, contact, options, properties)
  }

  // A new contact waits as `pending`. A stored one keeps its status until the person confirms:
  // a request through a form proves nothing about who sent it.
  contact ??= await transaction.contact.create({
    data: { ...getNewContactData(workspaceId, email, input, properties), status: "pending" },
    select: CONTACT_SELECT,
  })

  const now = new Date()
  const isEmailed = await isUnderEmailLimit(transaction, workspaceId, email, now)
  const consent = await transaction.consent.create({
    data: {
      workspaceId,
      contactId: contact.id,
      email,
      method: "double_opt_in",
      topicKeys: topics.map(topic => topic.key),
      requestedAt: now,
      emailedAt: isEmailed ? now : null,
      ipAddress: evidence.ipAddress,
      userAgent: evidence.userAgent,
      pageUrl: evidence.pageUrl,
    },
    select: { id: true, requestedAt: true, emailedAt: true },
  })

  return { result: "pending_confirmation", contact: toContact(contact), consent }
}

/**
 * Records a subscription request. A suppressed address stores nothing. An active contact
 * already subscribed to every topic named stores nothing either, so the request cannot be used
 * to mail a subscriber again. A request without double opt-in that `canSubscribeAtOnce` allows
 * subscribes the contact at once. Any other request stores a double opt-in consent row and, for
 * a new address, a `pending` contact with the input's fields. A request over the address's
 * email limit is stored with no `emailedAt`, and no email goes out for it. A stored contact's
 * fields and status stay as they are: a contact who unsubscribed or complained stays so until
 * the person confirms.
 */
export async function requestSubscription(
  options: RequestSubscriptionOptions,
): Promise<SubscriptionRequest> {
  const definitions = await listContactProperties(options.workspaceId)
  const { properties, issues } = validateContactProperties(
    definitions,
    options.contact.properties ?? {},
  )
  if (issues.length > 0) return { result: "refused", issues }

  function attempt() {
    return db.$transaction(transaction => writeRequest(transaction, options, properties))
  }

  // Two requests for one new address can race past the row lock, since there is no row to hold
  // yet: the loser hits the unique index and runs again, finding the winner's contact.
  try {
    return await attempt()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    return await attempt()
  }
}

/**
 * Applies a confirmation's checks in order: the request exists and is unused, the link has not
 * expired, the contact still has the address, and the address is not suppressed. `lock` takes
 * the consent's and the contact's rows for update.
 */
async function checkPendingConsent(
  transaction: Transaction,
  { workspaceId, consentId, isExpired }: ConfirmConsentOptions,
  lock: boolean,
): Promise<PendingConsent | ConsentRefusal> {
  const forUpdate = lock ? Prisma.sql`FOR UPDATE` : Prisma.empty
  const [consent] = await transaction.$queryRaw<
    { contactId: string | null; email: string; topicKeys: string[]; confirmedAt: Date | null }[]
  >`
    SELECT "contactId", "email", "topicKeys", "confirmedAt" FROM "Consent"
    WHERE "id" = ${consentId} AND "workspaceId" = ${workspaceId}
      AND "method" = 'double_opt_in'::"ConsentMethod"
    ${forUpdate}`
  if (!consent) return { result: "not_found" }
  // A used link says so even after it expired, so a person who confirmed is not told it failed.
  if (consent.confirmedAt) return { result: "already_confirmed" }
  if (isExpired) return { result: "expired" }
  if (!consent.contactId) return { result: "not_found" }

  const [contact] = await transaction.$queryRaw<{ email: string; status: string }[]>`
    SELECT "email", "status"::text AS status FROM "Contact"
    WHERE "id" = ${consent.contactId} ${forUpdate}`
  // A contact whose address changed since the request is not the one the link was sent to.
  if (contact?.email !== consent.email) return { result: "not_found" }

  if (await isSuppressed(transaction, workspaceId, contact.email)) return { result: "suppressed" }

  return {
    result: "pending",
    contactId: consent.contactId,
    topicKeys: consent.topicKeys,
    contact,
  }
}

/**
 * Answers what confirming a request would do, and changes nothing. The page a confirmation link
 * opens calls it, so a mail scanner that opens the link confirms nothing.
 */
export async function checkConsent(options: ConfirmConsentOptions): Promise<ConsentCheck> {
  const check = await checkPendingConsent(db, options, false)
  if (check.result !== "pending") return check

  return { result: "pending", email: check.contact.email }
}

/**
 * Confirms a double opt-in request: fills the consent's `confirmedAt`, makes the contact
 * `active` and subscribes it to each topic the request named that still exists. A request works
 * once (`checkPendingConsent`). One whose address was suppressed since changes nothing, and its
 * link keeps working once a person lifts the suppression. Every row involved is locked, so two
 * clicks on one link confirm once.
 */
export async function confirmConsent(options: ConfirmConsentOptions): Promise<ConsentConfirmation> {
  const { workspaceId, consentId } = options

  return await db.$transaction(async transaction => {
    const check = await checkPendingConsent(transaction, options, true)
    if (check.result !== "pending") return check
    const { contactId, topicKeys, contact } = check

    const now = new Date()
    await transaction.consent.update({ where: { id: consentId }, data: { confirmedAt: now } })
    const confirmed = await transaction.contact.update({
      where: { id: contactId },
      data: { status: "active" },
      select: CONTACT_SELECT,
    })

    const topics = await transaction.topic.findMany({
      where: { workspaceId, deletedAt: null },
      select: { id: true, key: true },
    })
    const requested = new Set(topicKeys)
    const subscribed = topics.filter(topic => requested.has(topic.key))
    // A contact that had unsubscribed from everything or complained asked for these topics only,
    // so every other one is turned off, a default-on one included.
    const unsubscribed = hasOptedOut(contact.status)
      ? topics.filter(topic => !requested.has(topic.key))
      : []

    await writeSubscriptions(transaction, {
      workspaceId,
      contactId,
      changes: [
        ...subscribed.map(topic => ({ topicId: topic.id, status: "subscribed" as const })),
        ...unsubscribed.map(topic => ({ topicId: topic.id, status: "unsubscribed" as const })),
      ],
      source: "confirmation",
    })

    return {
      result: "confirmed",
      contact: toContact(confirmed),
      topicKeys: subscribed.map(topic => topic.key),
    }
  })
}

/**
 * Which contacts the cleanup deletes: `pending`, created by a double opt-in request before the
 * cutoff, and mailed no confirmation since, so no link that still works points at them. A
 * request over the email limit mails nothing, so it never keeps a contact alive.
 */
function getUnconfirmedSql(cutoff: Date) {
  return Prisma.sql`
    contact."status" = 'pending'::"ContactStatus" AND contact."createdAt" < ${cutoff}
    AND EXISTS (
      SELECT 1 FROM "Consent" AS consent
      WHERE consent."contactId" = contact."id"
        AND consent."method" = 'double_opt_in'::"ConsentMethod"
    )
    AND NOT EXISTS (
      SELECT 1 FROM "Consent" AS consent
      WHERE consent."contactId" = contact."id" AND consent."emailedAt" >= ${cutoff}
    )`
}

/**
 * Deletes every contact `getUnconfirmedSql` matches, across workspaces, and answers how many.
 * Each contact is locked first and checked again by a statement that starts after the lock, so
 * a request that holds the contact's row while it stores a new consent finishes first and keeps
 * the contact. The consent rows stay, unlinked, as the record of what was asked.
 */
export async function deleteUnconfirmedContacts(cutoff: Date) {
  const candidates = await db.$queryRaw<{ id: string }[]>`
    SELECT contact."id" FROM "Contact" AS contact WHERE ${getUnconfirmedSql(cutoff)}`
  let deleted = 0

  for (const { id } of candidates) {
    deleted += await db.$transaction(async transaction => {
      await transaction.$queryRaw`SELECT 1 FROM "Contact" WHERE "id" = ${id} FOR UPDATE`
      return await transaction.$executeRaw`
        DELETE FROM "Contact" AS contact
        WHERE contact."id" = ${id} AND ${getUnconfirmedSql(cutoff)}`
    })
  }

  return deleted
}
