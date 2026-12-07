import { createHmac, timingSafeEqual } from "node:crypto"
import { fromUnix, toUnix } from "@underpin/utils"

/**
 * The signed tokens in the links of a workspace's emails, `<payload>.<signature>`, in the format
 * of `@underpin/notifications`' unsubscribe tokens: the payload is a base64url JSON array that
 * starts with a version and a kind, and the signature is its base64url HMAC-SHA256 under the
 * workspace's token secret. The kind keeps a token of one kind from passing for another, since
 * every kind is signed with the same secret.
 *
 * - `confirm` names a consent request and expires with it.
 * - `unsubscribe` names a contact and a topic, and never expires: a link in an old email must
 *   still stop the mail it came with.
 * - `preferences` names a contact and never expires, for the same reason.
 * - `web` names a broadcast and never expires: it opens the broadcast's web version, which every
 *   reader of a broadcast shares, so it names no contact.
 * - `click` names a broadcast's copy and the number of a link in it, and never expires. It names
 *   no URL: the redirect reads the URL from the broadcast, so a token can only reach a link the
 *   copy carried.
 */

/** What a confirmation token names: one consent request, and when its link stops working. */
export interface ConfirmTarget {
  consentId: string
  expiresAt: Date
}

/** What an unsubscribe token names: the contact, and the topic its email was sent for. */
export interface UnsubscribeTarget {
  contactId: string
  topicId: string
}

/** What a preferences token names: the contact whose topics the page manages. */
export interface PreferencesTarget {
  contactId: string
}

/** What a web version token names: the broadcast whose copy the page shows. */
export interface WebVersionTarget {
  broadcastId: string
}

/** What a click token names: the copy a reader clicked in, and which of its links. */
export interface ClickTarget {
  messageId: string
  linkIndex: number
}

const TOKEN_VERSION = 1

const MIN_SECRET_LENGTH = 32

function sign(secret: string, payload: string) {
  return createHmac("sha256", secret).update(payload).digest("base64url")
}

function assertSecret(secret: string) {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`A token secret must be at least ${MIN_SECRET_LENGTH} characters long`)
  }
}

function signToken(secret: string, kind: string, fields: readonly (string | number)[]) {
  assertSecret(secret)

  const payload = Buffer.from(JSON.stringify([TOKEN_VERSION, kind, ...fields])).toString(
    "base64url",
  )

  return `${payload}.${sign(secret, payload)}`
}

/**
 * The fields after the version and the kind of a token this secret signed for this kind, or
 * undefined for any other string.
 */
function readToken(secret: string, kind: string, token: string) {
  assertSecret(secret)

  const [payload, signature, ...rest] = token.split(".")
  if (!payload || !signature || rest.length > 0) return

  const expected = Buffer.from(sign(secret, payload))
  const actual = Buffer.from(signature)
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return

  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))
    if (!Array.isArray(parsed) || parsed[0] !== TOKEN_VERSION || parsed[1] !== kind) return

    return parsed.slice(2) as unknown[]
  } catch {
    return
  }
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}

/** Signs a confirmation token. The expiry is stored in whole seconds. */
export function createConfirmToken(secret: string, { consentId, expiresAt }: ConfirmTarget) {
  return signToken(secret, "confirm", [consentId, toUnix(expiresAt)])
}

/**
 * The target of a confirmation token this secret signed, or undefined for any other string. An
 * expired token still answers its target: the caller decides what an expired link shows.
 */
export function verifyConfirmToken(secret: string, token: string): ConfirmTarget | undefined {
  const fields = readToken(secret, "confirm", token)
  if (fields?.length !== 2) return

  const [consentId, expiresAt] = fields
  if (!isId(consentId) || !Number.isSafeInteger(expiresAt)) return

  return { consentId, expiresAt: fromUnix(expiresAt as number) }
}

/** Signs the token of an unsubscribe link and of the `List-Unsubscribe` header. */
export function createUnsubscribeToken(secret: string, { contactId, topicId }: UnsubscribeTarget) {
  return signToken(secret, "unsubscribe", [contactId, topicId])
}

/** The target of an unsubscribe token this secret signed, or undefined for any other string. */
export function verifyUnsubscribeToken(
  secret: string,
  token: string,
): UnsubscribeTarget | undefined {
  const fields = readToken(secret, "unsubscribe", token)
  if (fields?.length !== 2) return

  const [contactId, topicId] = fields
  if (!isId(contactId) || !isId(topicId)) return

  return { contactId, topicId }
}

/** Signs the token of a preferences link. */
export function createPreferencesToken(secret: string, { contactId }: PreferencesTarget) {
  return signToken(secret, "preferences", [contactId])
}

/** The target of a preferences token this secret signed, or undefined for any other string. */
export function verifyPreferencesToken(
  secret: string,
  token: string,
): PreferencesTarget | undefined {
  const fields = readToken(secret, "preferences", token)
  if (fields?.length !== 1) return

  const [contactId] = fields
  if (!isId(contactId)) return

  return { contactId }
}

/** Signs the token of a broadcast's web version link. */
export function createWebVersionToken(secret: string, { broadcastId }: WebVersionTarget) {
  return signToken(secret, "web", [broadcastId])
}

/** The target of a web version token this secret signed, or undefined for any other string. */
export function verifyWebVersionToken(secret: string, token: string): WebVersionTarget | undefined {
  const fields = readToken(secret, "web", token)
  if (fields?.length !== 1) return

  const [broadcastId] = fields
  if (!isId(broadcastId)) return

  return { broadcastId }
}

/** Signs the token of a tracked link in a broadcast's copy. */
export function createClickToken(secret: string, { messageId, linkIndex }: ClickTarget) {
  return signToken(secret, "click", [messageId, linkIndex])
}

/** The target of a click token this secret signed, or undefined for any other string. */
export function verifyClickToken(secret: string, token: string): ClickTarget | undefined {
  const fields = readToken(secret, "click", token)
  if (fields?.length !== 2) return

  const [messageId, linkIndex] = fields
  if (!isId(messageId) || typeof linkIndex !== "number") return
  if (!Number.isSafeInteger(linkIndex) || linkIndex < 0) return

  return { messageId, linkIndex }
}
