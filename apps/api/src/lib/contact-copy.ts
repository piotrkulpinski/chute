import { formatRejectReason, type RejectReason } from "@chute/core/address-checks"
import type { CopiedContact } from "@chute/core/contacts"
import {
  type CopyTopic,
  createCopiedContact,
  optOutCopiedContact,
} from "@chute/database/contact-copies"
import { getContactsByEmails } from "@chute/database/contacts"
import { getSuppressedEmails } from "@chute/database/suppression-checks"
import { createSuppression } from "@chute/database/suppressions"
import { checkAddresses } from "./address-checks"

/**
 * A copy of a list from another tool into a workspace, such as a newsletter list moving to
 * Chute. Each address gets one outcome, and a dry run answers the same outcomes without writing.
 */

interface CopyContactsOptions {
  workspaceId: string
  contacts: readonly CopiedContact[]
  topics: CopyTopic[]
  source: string
  dryRun: boolean
}

/** An address the copy refused, by its first row in the file. */
interface CopyRejection {
  row: number
  email: string
  errors: string[]
  reason: RejectReason
}

/** How many addresses ended in each outcome, and the refused ones. */
export interface CopyResult {
  /** New contacts, subscribed to the topics. */
  created: number
  /** Unsubscribed addresses, opted out of the topics, whether new or stored. */
  unsubscribed: number
  /** Subscribed addresses the workspace had already, left as they are. */
  kept: number
  /** Addresses bounced or complained in the other tool, or suppressed here already. */
  suppressed: number
  rejected: CopyRejection[]
}

/** The note a suppression a copy adds carries. */
const COPY_NOTE = "Copied from another tool"

/**
 * Copies the contacts, one outcome per address:
 *
 * 1. A bounced or complained address adds that suppression, with the same effects as an SES
 *    event, whether or not the workspace has a contact for it (`suppressed`).
 * 2. An unsubscribed address the workspace has a contact for is opted out of the topics, its
 *    status and fields left as they are (`unsubscribed`).
 * 3. A subscribed address the workspace has a contact for is left as it is (`kept`): a copy
 *    never subscribes a stored contact, so an opt-out from an earlier call or from Chute holds.
 * 4. A new address a suppression covers already stores nothing (`suppressed`).
 * 5. A new address the checks refuse stores nothing (`rejected`, with the reason).
 * 6. Every other address becomes a contact (`created`, or `unsubscribed` with an opt-out).
 *
 * The strictest state wins across calls too, so a list split into chunks or copied from two
 * tools ends the same in any order. Running a copy again changes nothing.
 */
export async function copyContacts({
  workspaceId,
  contacts,
  topics,
  source,
  dryRun,
}: CopyContactsOptions): Promise<CopyResult> {
  const result: CopyResult = { created: 0, unsubscribed: 0, kept: 0, suppressed: 0, rejected: [] }

  async function optOut(email: string) {
    if (!dryRun) await optOutCopiedContact(workspaceId, email, topics)
    result.unsubscribed++
  }

  const reported = contacts.filter(
    contact => contact.status === "bounced" || contact.status === "complained",
  )
  for (const contact of reported) {
    if (!dryRun) {
      const reason = contact.status === "complained" ? "complaint" : "bounce"
      await createSuppression({ workspaceId, email: contact.email, reason, note: COPY_NOTE })
    }
    result.suppressed++
  }

  const others = contacts.filter(
    contact => contact.status === "subscribed" || contact.status === "unsubscribed",
  )
  const emails = others.map(contact => contact.email)
  const stored = new Set(
    (await getContactsByEmails(workspaceId, emails)).map(contact => contact.email),
  )
  const suppressed = await getSuppressedEmails(workspaceId, emails)

  const candidates: CopiedContact[] = []
  for (const contact of others) {
    if (!stored.has(contact.email)) {
      if (suppressed.has(contact.email)) result.suppressed++
      else candidates.push(contact)
    } else if (contact.status === "unsubscribed") {
      await optOut(contact.email)
    } else {
      result.kept++
    }
  }

  const rejections = await checkAddresses(candidates.map(contact => contact.email))
  for (const contact of candidates) {
    const reason = rejections.get(contact.email)
    if (reason) {
      result.rejected.push({
        row: contact.row,
        email: contact.email,
        errors: [formatRejectReason(reason)],
        reason,
      })
      continue
    }

    const status = contact.status === "subscribed" ? "subscribed" : "unsubscribed"
    const outcome = dryRun
      ? "created"
      : await createCopiedContact({ workspaceId, contact: { ...contact, status }, topics, source })

    // A signup that stored the address meanwhile is a stored contact like any other.
    if (outcome === "exists" && status === "unsubscribed") await optOut(contact.email)
    else if (outcome === "exists") result.kept++
    else if (status === "subscribed") result.created++
    else result.unsubscribed++
  }

  return result
}
