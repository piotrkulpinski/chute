import { normalizeEmail } from "@chute/core/email"
import type { SuppressionReason } from "./generated/client/enums"
import { db, type Transaction } from "./index"

/**
 * How a send, a contact write and a confirmation read the suppression lists: a workspace's own
 * rows and the account-wide ones. Kept apart from `suppressions.ts`, which imports the topic
 * queries, so the contact and topic queries read a suppression without an import cycle.
 */

// The reasons from the weakest to the strongest. A complaint is the person's own request for no
// more email, so it outranks a bounce, and a bounce outranks a person's manual entry.
export const REASON_ORDER: SuppressionReason[] = ["manual", "bounce", "complaint"]

/** The rows a workspace's checks and list read: its own and the account-wide ones. */
export function getVisibleWhere(workspaceId: string) {
  return { OR: [{ workspaceId }, { workspaceId: null }] }
}

/**
 * The workspace a suppression for the reason belongs to: none for a bounce, which holds in every
 * workspace, and the given one for a complaint or a manual entry.
 */
export function findSuppressionWorkspaceId(reason: SuppressionReason, workspaceId: string) {
  return reason === "bounce" ? null : workspaceId
}

/**
 * The suppression that holds for the address in the workspace, its own or the account-wide one,
 * the stronger reason first. Undefined when neither exists. Runs inside the caller's transaction
 * when it passes one.
 */
export async function findSuppression(
  workspaceId: string,
  email: string,
  client: Transaction = db,
) {
  const rows = await client.suppression.findMany({
    where: { email: normalizeEmail(email), ...getVisibleWhere(workspaceId) },
    select: { id: true, reason: true, workspaceId: true },
  })

  return rows.toSorted((a, b) => REASON_ORDER.indexOf(b.reason) - REASON_ORDER.indexOf(a.reason))[0]
}

/**
 * The addresses among these that a suppression covers in the workspace, its own or an
 * account-wide one, by their normalized form.
 */
export async function getSuppressedEmails(workspaceId: string, emails: readonly string[]) {
  const rows = await db.suppression.findMany({
    where: { email: { in: emails.map(normalizeEmail) }, ...getVisibleWhere(workspaceId) },
    select: { email: true },
  })

  return new Set(rows.map(row => row.email))
}
