import type { CopiedContact } from "@chute/core/contacts"
import { normalizeEmail } from "@chute/core/email"
import { isUniqueViolation } from "./errors"
import { db } from "./index"
import { writeSubscriptions } from "./topics"

/**
 * The writes of a copy of a list from another tool. A copy only tightens: it creates a contact
 * for an address the workspace lacks, and it may opt a stored contact out of the copy's topics,
 * but it never subscribes a stored contact or changes its fields or status. A contact that
 * signed up through Chute keeps that choice, and an opt-out from any source holds.
 */

/** A topic a copy subscribes new contacts to, checked to exist. */
export interface CopyTopic {
  id: string
  key: string
}

interface CreateCopiedContactOptions {
  workspaceId: string
  /** A copied row whose address stores a contact: a bounce or a complaint stores none. */
  contact: Omit<CopiedContact, "row" | "status"> & { status: "subscribed" | "unsubscribed" }
  /** The topics a subscribed address joins and an unsubscribed one opts out of. */
  topics: CopyTopic[]
  /** The contact's `source`. */
  source: string
}

/** The opt-out rows for the copy's topics, which only ever tighten a contact's choices. */
function getOptOuts(topics: CopyTopic[]) {
  return topics.map(topic => ({ topicId: topic.id, status: "unsubscribed" as const }))
}

/**
 * Creates the contact a copied row describes, or answers `exists` when the workspace has one at
 * the address, which stays as it is. A subscribed address is created `active`, subscribed to the
 * topics, with a consent row of method `import` dated at its signup time (now when the list has
 * none). An unsubscribed one is created `active` with an opt-out for each of the topics, and no
 * consent: it left a list, not every email the workspace sends, so a notification topic still
 * reaches it. Only double opt-in brings it back to those topics.
 */
export async function createCopiedContact({
  workspaceId,
  contact: input,
  topics,
  source,
}: CreateCopiedContactOptions) {
  const email = normalizeEmail(input.email)

  try {
    await db.$transaction(async transaction => {
      const contact = await transaction.contact.create({
        data: {
          workspaceId,
          email,
          firstName: input.firstName ?? null,
          lastName: input.lastName ?? null,
          properties: Object.fromEntries(
            Object.entries(input.properties).filter(entry => entry[1] !== null),
          ),
          source,
          status: "active",
        },
        select: { id: true },
      })

      if (input.status === "unsubscribed") {
        await writeSubscriptions(transaction, {
          workspaceId,
          contactId: contact.id,
          changes: getOptOuts(topics),
          source: "api",
        })
        return
      }

      const signedUpAt = input.subscribedAt ?? new Date()
      await transaction.consent.create({
        data: {
          workspaceId,
          contactId: contact.id,
          email,
          method: "import",
          topicKeys: topics.map(topic => topic.key),
          requestedAt: signedUpAt,
          confirmedAt: signedUpAt,
        },
      })
      await writeSubscriptions(transaction, {
        workspaceId,
        contactId: contact.id,
        changes: topics.map(topic => ({ topicId: topic.id, status: "subscribed" as const })),
        source: "api",
      })
    })
  } catch (error) {
    // A signup that stored the address since the copy read it wins, and the copy keeps it.
    if (isUniqueViolation(error)) return "exists"
    throw error
  }

  return "created"
}

/**
 * Opts the workspace's contact at the address out of the copy's topics, under the contact's row
 * lock, with `api` as the source. Its status and fields stay. A topic it is already out of keeps
 * its row as it is, so a repeat changes nothing. False when the address has no contact.
 */
export async function optOutCopiedContact(workspaceId: string, email: string, topics: CopyTopic[]) {
  return await db.$transaction(async transaction => {
    const [contact] = await transaction.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Contact"
      WHERE "workspaceId" = ${workspaceId} AND "email" = ${normalizeEmail(email)} FOR UPDATE`
    if (!contact) return false

    await writeSubscriptions(transaction, {
      workspaceId,
      contactId: contact.id,
      changes: getOptOuts(topics),
      source: "api",
    })
    return true
  })
}
