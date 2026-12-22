import { normalizeEmail } from "@chute/core/email"
import { and, eq, isNull, or } from "drizzle-orm"
import type { SuppressionReason } from "./enums"
import { db, type DatabaseClient } from "./index"
import { suppressions } from "./schema"
import { matchesAnyText } from "./search"

/**
 * How a send, a contact write and a confirmation read the suppression lists: a workspace's own
 * rows and the account-wide ones. Kept apart from `suppressions.ts`, which imports the topic
 * queries, so the contact and topic queries read a suppression without an import cycle.
 */

// The reasons from the weakest to the strongest. A complaint is the person's own request for no
// more email, so it outranks a bounce, and a bounce outranks a person's manual entry.
export const REASON_ORDER: SuppressionReason[] = ["manual", "bounce", "complaint"]

/** The rows a workspace's checks and list read: its own and the account-wide ones. */
export function buildVisibleWhere(workspaceId: string) {
  return or(eq(suppressions.workspaceId, workspaceId), isNull(suppressions.workspaceId))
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
  client: DatabaseClient = db,
) {
  const rows = await client
    .select({
      id: suppressions.id,
      reason: suppressions.reason,
      workspaceId: suppressions.workspaceId,
    })
    .from(suppressions)
    .where(and(eq(suppressions.email, normalizeEmail(email)), buildVisibleWhere(workspaceId)))

  return rows.toSorted((a, b) => REASON_ORDER.indexOf(b.reason) - REASON_ORDER.indexOf(a.reason))[0]
}

/**
 * The addresses among these that a suppression covers in the workspace, its own or an
 * account-wide one, by their normalized form.
 */
export async function getSuppressedEmails(workspaceId: string, emails: readonly string[]) {
  const rows = await db
    .select({ email: suppressions.email })
    .from(suppressions)
    .where(
      and(
        matchesAnyText(suppressions.email, emails.map(normalizeEmail)),
        buildVisibleWhere(workspaceId),
      ),
    )

  return new Set(rows.map(row => row.email))
}
