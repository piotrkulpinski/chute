import { findContact } from "@chute/database/contacts"
import { hasTopic, listContactSubscriptions, setContactSubscriptions } from "@chute/database/topics"
import { findWorkspaceTokenSecret } from "@chute/database/workspaces"
import {
  createPreferencesToken,
  verifyPreferencesToken,
  verifyUnsubscribeToken,
} from "./link-tokens"

/**
 * What the links in a workspace's emails do for the contact they name: the one-click
 * unsubscribe, and the preferences page that lists every topic. The public routes call these,
 * and only a POST changes a subscription: mail scanners open every link with a GET.
 */

/** The contact a link names, as the preferences page needs it. */
export type LinkContact = Pick<
  NonNullable<Awaited<ReturnType<typeof findContact>>>,
  "id" | "email" | "status"
>

/** What an unsubscribe link names, with the token of the preferences form it opens. */
interface UnsubscribeLink {
  contact: LinkContact
  topicId: string
  preferencesToken: string
}

interface SavePreferencesOptions {
  workspaceId: string
  contact: LinkContact
  /** The ids of the topics the form showed. A topic created since keeps its state. */
  shownTopicIds: ReadonlySet<string>
  /** The ids of the shown topics the person left on. */
  subscribedTopicIds: ReadonlySet<string>
}

/** The workspace whose public domain serves a preferences link. */
interface PublicWorkspace {
  id: string
  publicDomain: string
}

/**
 * What saving the preferences did. `blocked` means the contact opted out of everything while
 * the form was open, so nothing was turned on.
 */
type SavePreferencesResult = "saved" | "blocked"

/** The contact of the workspace a token names. Undefined when it is gone. */
async function findLinkContact(workspaceId: string, contactId: string) {
  const contact = await findContact({ workspaceId, contact: contactId })
  if (!contact) return

  return { id: contact.id, email: contact.email, status: contact.status }
}

/**
 * Whether the page may turn this topic on for this contact. Only a notification topic, for an
 * `active` contact: a marketing topic needs the evidence double opt-in records, a contact that
 * opted out of everything comes back through double opt-in, and a `pending` contact gets no
 * opt-in topic before it confirms.
 */
export function canSubscribe(contactStatus: string, topicKind: string) {
  return contactStatus === "active" && topicKind === "notification"
}

/**
 * The contact and topic an unsubscribe token names, or undefined for a token the workspace did
 * not sign, a contact that is gone, or a topic the workspace never had.
 */
export async function findUnsubscribeLink(
  workspaceId: string,
  token: string,
): Promise<UnsubscribeLink | undefined> {
  const secret = await findWorkspaceTokenSecret(workspaceId)
  if (secret === undefined) return

  const target = verifyUnsubscribeToken(secret, token)
  if (!target || !(await hasTopic(workspaceId, target.topicId))) return

  const contact = await findLinkContact(workspaceId, target.contactId)
  if (!contact) return

  return {
    contact,
    topicId: target.topicId,
    preferencesToken: createPreferencesToken(secret, { contactId: contact.id }),
  }
}

/**
 * The signed link to a contact's preferences page on the workspace's public domain, the page an
 * unsubscribe link in its emails opens. Undefined when the workspace is gone.
 */
export async function findPreferencesUrl(workspace: PublicWorkspace, contactId: string) {
  const secret = await findWorkspaceTokenSecret(workspace.id)
  if (secret === undefined) return

  const token = createPreferencesToken(secret, { contactId })
  return `https://${workspace.publicDomain}/preferences/${token}`
}

/** The contact a preferences token names, or undefined. */
export async function findPreferencesLink(workspaceId: string, token: string) {
  const secret = await findWorkspaceTokenSecret(workspaceId)
  if (secret === undefined) return

  const target = verifyPreferencesToken(secret, token)
  if (!target) return

  return await findLinkContact(workspaceId, target.contactId)
}

/**
 * Unsubscribes the contact an unsubscribe link names from its topic, as RFC 8058's one-click
 * POST asks. A repeat changes nothing, not even the row's `changedAt`. False for a token that
 * names nothing.
 */
export async function unsubscribeWithLink(workspaceId: string, token: string) {
  const link = await findUnsubscribeLink(workspaceId, token)
  if (!link) return false

  await setContactSubscriptions({
    workspaceId,
    contactId: link.contact.id,
    changes: [{ topicId: link.topicId, status: "unsubscribed" }],
    source: "one_click",
  })
  return true
}

/**
 * Applies the preferences form: each shown topic whose box changed is written with the source
 * `preferences`. A box turned on is ignored unless `canSubscribe` allows it.
 */
export async function savePreferences({
  workspaceId,
  contact,
  shownTopicIds,
  subscribedTopicIds,
}: SavePreferencesOptions): Promise<SavePreferencesResult> {
  const current = await listContactSubscriptions(workspaceId, contact)

  const changes = current.flatMap(({ topic, isSubscribed }) => {
    if (!shownTopicIds.has(topic.id)) return []

    const wanted = subscribedTopicIds.has(topic.id)
    if (wanted === isSubscribed || (wanted && !canSubscribe(contact.status, topic.kind))) {
      return []
    }

    return [{ topicId: topic.id, status: wanted ? "subscribed" : "unsubscribed" } as const]
  })
  if (changes.length === 0) return "saved"

  const result = await setContactSubscriptions({
    workspaceId,
    contactId: contact.id,
    changes,
    source: "preferences",
  })

  return result?.status === "blocked" ? "blocked" : "saved"
}
