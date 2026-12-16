import { normalizeEmail } from "@chute/core/email"
import { getPagination } from "@underpin/utils"
import { and, desc, eq, inArray, isNull, like, notInArray } from "drizzle-orm"
import type { SuppressionReason } from "./enums"
import { db, requireRow, type Transaction } from "./index"
import type { PageOptions } from "./pagination"
import { contacts, suppressionRemovals, suppressions } from "./schema"
import { escapeLikePattern, matchesAnyText } from "./search"
import { findSuppressionWorkspaceId, buildVisibleWhere, REASON_ORDER } from "./suppression-checks"
import { unsubscribeFromEveryTopic } from "./topics"

/**
 * The queries for the suppression lists and the log of suppressions people removed. A permanent
 * bounce is account-wide, a row without a workspace, since every workspace sends through one SES
 * account. A complaint and a manual entry belong to the workspace whose email caused them: a
 * person who marked one app's email as spam may still want another's.
 */

interface ListSuppressionsOptions extends PageOptions {
  workspaceId: string
  /** Part of the address. */
  query?: string
  reasons?: SuppressionReason[]
}

interface RemoveSuppressionOptions {
  workspaceId: string
  id: string
  /** Why the person removes it. Stored in the log. */
  note: string
  /** The person removing it. */
  userId: string
}

/** A reason SES reports, which a caller may also add through the API. */
type ReportedReason = Extract<SuppressionReason, "bounce" | "complaint">

interface CreateSuppressionOptions {
  workspaceId: string
  email: string
  reason: ReportedReason
  /** Where the address came from, in the caller's words. */
  note?: string
}

interface LockSuppressionOptions extends CreateSuppressionOptions {
  /** The workspace the row holds in. Null for an account-wide row. */
  targetWorkspaceId: string | null
}

function getSuppressionScope(workspaceId: string | null) {
  return workspaceId === null
    ? isNull(suppressions.workspaceId)
    : eq(suppressions.workspaceId, workspaceId)
}

interface RaiseSuppressionsOptions {
  /** Null for the account-wide rows. */
  workspaceId: string | null
  emails: string[]
  reason: ReportedReason
  /** The event that reported the stronger reason. */
  eventId?: string
  note?: string
}

/**
 * Applies what a bounce or a complaint means for the contacts at these addresses, inside the
 * caller's transaction. A bounce marks a contact `bounced` in every workspace, except a contact
 * that complained or unsubscribed, whose opt-out lifting the suppression must not undo, and a
 * `pending` one, which lifting it would make `active` without a confirmation. The suppression
 * alone stops every send to those. A complaint marks the workspace's contact `complained` and
 * unsubscribes it from every topic, a default-on one included, with `complaint` as the source.
 * Running it twice changes nothing more.
 */
export async function applySuppressionEffects(
  transaction: Transaction,
  workspaceId: string,
  emails: string[],
  reason: ReportedReason,
) {
  const status = reason === "complaint" ? "complained" : "bounced"
  await transaction
    .update(contacts)
    .set({ status })
    .where(
      and(
        reason === "complaint" ? eq(contacts.workspaceId, workspaceId) : undefined,
        matchesAnyText(contacts.email, emails),
        // A repeat leaves the contact's update time alone.
        notInArray(
          contacts.status,
          reason === "bounce" ? ["bounced", "complained", "unsubscribed", "pending"] : [status],
        ),
      ),
    )

  if (reason === "complaint") {
    await unsubscribeFromEveryTopic(transaction, workspaceId, emails)
  }
}

/**
 * Raises the workspace's suppressions of these addresses to the reason when it outranks the
 * stored one, inside the caller's transaction, so every path that adds a suppression stores the
 * same reason. The stored `eventId` and `note` stay unless this call gives its own, so the
 * earlier cause stays on record. Answers how many rows it raised.
 */
export async function raiseSuppressions(
  transaction: Transaction,
  { workspaceId, emails, reason, eventId, note }: RaiseSuppressionsOptions,
) {
  const weaker = REASON_ORDER.slice(0, REASON_ORDER.indexOf(reason))
  const result = await transaction
    .update(suppressions)
    .set({ reason, ...(eventId && { eventId }), ...(note && { note }) })
    .where(
      and(
        getSuppressionScope(workspaceId),
        matchesAnyText(suppressions.email, emails),
        inArray(suppressions.reason, weaker),
      ),
    )

  return result.rowCount ?? 0
}

/**
 * The suppressions that hold in the workspace, its own and the account-wide ones, newest first,
 * one page at a time, with how many match across every page.
 */
export async function listSuppressions({
  workspaceId,
  query,
  reasons,
  page,
  perPage,
}: ListSuppressionsOptions) {
  const term = query?.trim()
  const where = and(
    buildVisibleWhere(workspaceId),
    term ? like(suppressions.email, `%${escapeLikePattern(normalizeEmail(term))}%`) : undefined,
    reasons?.length ? inArray(suppressions.reason, reasons) : undefined,
  )
  const { skip, take } = getPagination({ page, perPage })
  const [data, total] = await Promise.all([
    db
      .select()
      .from(suppressions)
      .where(where)
      .orderBy(desc(suppressions.createdAt), desc(suppressions.id))
      .limit(take)
      .offset(skip),
    db.$count(suppressions, where),
  ])

  return { data, total }
}

/**
 * Sets the address's `bounced` contacts back to `active` after its suppression was deleted: in the
 * suppression's workspace, or in every workspace for an account-wide one. A workspace another
 * suppression of the address still covers keeps its contact `bounced`.
 */
async function reactivateBouncedContacts(
  transaction: Transaction,
  { workspaceId, email }: { workspaceId: string | null; email: string },
) {
  const remaining = await transaction
    .select({ workspaceId: suppressions.workspaceId })
    .from(suppressions)
    .where(eq(suppressions.email, email))
  if (remaining.some(row => row.workspaceId === null)) return

  const covered = remaining.flatMap(row => row.workspaceId ?? [])
  if (workspaceId !== null && covered.includes(workspaceId)) return

  await transaction
    .update(contacts)
    .set({ status: "active" })
    .where(
      and(
        workspaceId === null
          ? notInArray(contacts.workspaceId, covered)
          : eq(contacts.workspaceId, workspaceId),
        eq(contacts.email, email),
        eq(contacts.status, "bounced"),
      ),
    )
}

/**
 * Lifts a suppression of the workspace or an account-wide one, and logs who lifted it and why, in
 * one transaction, so a suppression never disappears without its log row. Lifting an
 * account-wide bounce lifts it for every workspace. A `bounced` contact becomes `active` again,
 * in every workspace for an account-wide bounce, as the address may be reachable now, unless
 * another suppression still covers it there. A complaint's opt-out outlives its suppression: a
 * `complained` contact stays `complained` with its subscriptions as they are, and an address
 * with no contact gets a `complained` one, so no topic counts the address until the contact opts
 * in again. Undefined when the suppression is gone.
 */
export async function removeSuppression({
  workspaceId,
  id,
  note,
  userId,
}: RemoveSuppressionOptions) {
  return await db.transaction(async transaction => {
    // DELETE locks the row and returns the reason it removed, even if a concurrent write raised it.
    const [suppression] = await transaction
      .delete(suppressions)
      .where(and(eq(suppressions.id, id), buildVisibleWhere(workspaceId)))
      .returning()
    if (!suppression) return

    const removal = requireRow(
      await transaction
        .insert(suppressionRemovals)
        .values({
          workspaceId: suppression.workspaceId,
          email: suppression.email,
          suppressionReason: suppression.reason,
          suppressedAt: suppression.createdAt,
          note,
          removedById: userId,
        })
        .returning(),
    )

    if (suppression.reason === "complaint" && suppression.workspaceId !== null) {
      await transaction
        .insert(contacts)
        .values({
          workspaceId: suppression.workspaceId,
          email: suppression.email,
          status: "complained",
        })
        .onConflictDoNothing({ target: [contacts.workspaceId, contacts.email] })
    } else {
      await reactivateBouncedContacts(transaction, suppression)
    }

    return removal
  })
}

/**
 * Locks the suppression of the address in the workspace, or the account-wide one when
 * `workspaceId` is null, creating it when there is none. Undefined when a removal deleted the row
 * between the insert and the lock.
 */
async function lockSuppression(
  transaction: Transaction,
  { targetWorkspaceId, workspaceId, email, reason, note }: LockSuppressionOptions,
) {
  const [inserted] = await transaction
    .insert(suppressions)
    .values({ workspaceId: targetWorkspaceId, sourceWorkspaceId: workspaceId, email, reason, note })
    .onConflictDoNothing()
    .returning()
  if (inserted) return { suppression: inserted, created: true }

  const [row] = await transaction
    .select()
    .from(suppressions)
    .where(and(getSuppressionScope(targetWorkspaceId), eq(suppressions.email, email)))
    .for("update")
  if (!row) return

  return { suppression: row, created: false }
}

/**
 * Adds an address the workspace reported elsewhere, such as an import from an app that sent
 * through SES itself, with the same effects as a bounce or a complaint SES reports. A bounce is
 * account-wide, a complaint the workspace's own. An address already suppressed keeps its row and
 * gains the stronger reason (`raiseSuppressions`). The effects of the stored reason apply again
 * on every call, so a repeat is harmless. `created` says whether the row is new.
 */
export async function createSuppression(options: CreateSuppressionOptions) {
  const targetWorkspaceId = findSuppressionWorkspaceId(options.reason, options.workspaceId)
  const email = normalizeEmail(options.email)
  const input = { ...options, targetWorkspaceId, email }

  return await db.transaction(async transaction => {
    // A removal that wins the race deletes the row after the insert skipped it. The second try
    // then inserts.
    const locked =
      (await lockSuppression(transaction, input)) ?? (await lockSuppression(transaction, input))
    if (!locked) throw new Error("A removal deleted the suppression twice during its creation")

    const { reason: requested, note } = options
    const raised =
      !locked.created &&
      (await raiseSuppressions(transaction, {
        workspaceId: targetWorkspaceId,
        emails: [email],
        reason: requested,
        note,
      })) > 0
    const reason = raised ? requested : locked.suppression.reason

    if (reason !== "manual") {
      await applySuppressionEffects(transaction, options.workspaceId, [email], reason)
    }

    const suppression = raised
      ? requireRow(
          await transaction
            .select()
            .from(suppressions)
            .where(eq(suppressions.id, locked.suppression.id)),
        )
      : locked.suppression
    return { suppression, created: locked.created }
  })
}
