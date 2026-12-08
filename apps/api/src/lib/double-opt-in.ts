import { readWorkspaceBranding } from "@chute/core/workspaces"
import { checkConsent, confirmConsent } from "@chute/database/consents"
import { createTransactionalMessage } from "@chute/database/messages"
import { findWorkspaceTokenSecret } from "@chute/database/workspaces"
import { renderConfirmSubscriptionEmail } from "@chute/layouts/confirm-subscription"
import { DAY_MS } from "@underpin/utils"
import { enqueueSendEmail } from "../jobs/send-email"
import { createConfirmToken, verifyConfirmToken } from "./link-tokens"

/**
 * The two ends of double opt-in: the confirmation email a request sends, and the confirmation
 * its link leads to. The link opens a page (`checkConfirmLink`) that changes nothing, since mail
 * scanners open links, and its button posts to `POST /confirm/:token`, which calls
 * `confirmSubscription`. Every surface confirms the same way.
 */

/**
 * How many days a confirmation link works. A `pending` contact without a request in that time
 * is deleted by the daily cleanup, so a link never outlives its contact.
 */
const CONFIRMATION_DAYS = 7

/** `CONFIRMATION_DAYS` in milliseconds, which the cleanup job counts back from now. */
export const CONFIRMATION_MS = CONFIRMATION_DAYS * DAY_MS

/** What the confirmation email needs of the workspace. */
interface ConfirmationWorkspace {
  id: string
  name: string
  publicDomain: string
  transactionalFrom: string
  transactionalReplyTo: string | null
  branding: unknown
}

interface SendConfirmationEmailOptions {
  workspace: ConfirmationWorkspace
  to: string
  consent: { id: string; requestedAt: Date }
  topicNames: string[]
}

interface ConfirmSubscriptionOptions {
  workspaceId: string
  token: string
  now?: Date
}

/** The consent request a confirmation link names, once its token is checked. */
interface ConsentTarget {
  consentId: string
  isExpired: boolean
}

/**
 * What confirming a link did. `invalid` covers a token the workspace did not sign, a
 * request that is gone, and a contact deleted or given another address since. `suppressed`
 * means the address was suppressed after the request, so nothing changed.
 */
export type ConfirmSubscriptionResult =
  | { result: "confirmed"; contactId: string; topicKeys: string[] }
  | { result: "already_confirmed" | "expired" | "invalid" | "suppressed" }

/**
 * What a check of a confirmation link found. `pending`: the button would confirm the request for
 * `email`. Every other result is what confirming would answer.
 */
export type ConfirmLinkCheck =
  | { result: "pending"; email: string }
  | Exclude<ConfirmSubscriptionResult, { result: "confirmed" }>

/** The confirmation link on the workspace's public domain. */
function getConfirmUrl(publicDomain: string, token: string) {
  return `https://${publicDomain}/confirm/${token}`
}

/**
 * Renders the confirmation email in the workspace's layout and stores it as a transactional
 * message, queued like any other send. The consent id is its dedupe key, so a request is mailed
 * once.
 */
export async function sendConfirmationEmail({
  workspace,
  to,
  consent,
  topicNames,
}: SendConfirmationEmailOptions) {
  const secret = await findWorkspaceTokenSecret(workspace.id)
  if (secret === undefined) throw new Error(`The workspace ${workspace.id} is gone`)

  const expiresAt = new Date(consent.requestedAt.getTime() + CONFIRMATION_MS)
  const token = createConfirmToken(secret, { consentId: consent.id, expiresAt })
  const branding = readWorkspaceBranding(workspace.branding)

  const email = await renderConfirmSubscriptionEmail({
    branding: { ...branding, name: branding.name ?? workspace.name },
    confirmUrl: getConfirmUrl(workspace.publicDomain, token),
    topicNames,
    expiresInDays: CONFIRMATION_DAYS,
  })

  const { message } = await createTransactionalMessage({
    workspaceId: workspace.id,
    to,
    from: workspace.transactionalFrom,
    replyTo: workspace.transactionalReplyTo ?? undefined,
    subject: email.subject,
    html: email.html,
    text: email.text,
    templateKey: "confirm-subscription",
    dedupeKey: `consent:${consent.id}`,
    enqueue: enqueueSendEmail,
  })

  return message
}

/** Checks the token against the workspace's secret and reads the request it names. */
async function findConsentTarget(
  workspaceId: string,
  token: string,
  now: Date,
): Promise<ConsentTarget | undefined> {
  const secret = await findWorkspaceTokenSecret(workspaceId)
  if (secret === undefined) return

  const target = verifyConfirmToken(secret, token)
  if (!target) return

  return { consentId: target.consentId, isExpired: target.expiresAt.getTime() <= now.getTime() }
}

/**
 * Answers what confirming a link would do, and changes nothing. The page the link opens shows a
 * confirm button only for `pending`, and the outcome page for every other result.
 */
export async function checkConfirmLink({
  workspaceId,
  token,
  now = new Date(),
}: ConfirmSubscriptionOptions): Promise<ConfirmLinkCheck> {
  const target = await findConsentTarget(workspaceId, token, now)
  if (!target) return { result: "invalid" }

  const check = await checkConsent({ workspaceId, ...target })
  if (check.result === "not_found") return { result: "invalid" }

  return check
}

/**
 * Confirms the request a link names: checks the token against the workspace's secret, then
 * records the consent, activates the contact and subscribes it (`confirmConsent`). A link works
 * once, and a later click answers `already_confirmed`, even after the link's expiry, so a person
 * who confirmed is never told the link failed.
 */
export async function confirmSubscription({
  workspaceId,
  token,
  now = new Date(),
}: ConfirmSubscriptionOptions): Promise<ConfirmSubscriptionResult> {
  const target = await findConsentTarget(workspaceId, token, now)
  if (!target) return { result: "invalid" }

  const confirmation = await confirmConsent({ workspaceId, ...target })

  switch (confirmation.result) {
    case "confirmed":
      return {
        result: "confirmed",
        contactId: confirmation.contact.id,
        topicKeys: confirmation.topicKeys,
      }
    case "not_found":
      return { result: "invalid" }
    default:
      return { result: confirmation.result }
  }
}
