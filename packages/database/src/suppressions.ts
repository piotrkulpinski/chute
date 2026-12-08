import { normalizeEmail } from "@chute/core/email"
import { getPagination } from "@underpin/utils"
import type { Prisma } from "./generated/client/client"
import type { SuppressionReason } from "./generated/client/enums"
import { db, type Transaction } from "./index"
import type { PageOptions } from "./pagination"
import { escapeLikePattern } from "./search"
import { findSuppressionWorkspaceId, getVisibleWhere, REASON_ORDER } from "./suppression-checks"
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

const SUPPRESSION_SELECT = {
  id: true,
  email: true,
  reason: true,
  note: true,
  eventId: true,
  createdAt: true,
  workspaceId: true,
  sourceWorkspaceId: true,
} as const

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
  await transaction.contact.updateMany({
    where: {
      workspaceId: findSuppressionWorkspaceId(reason, workspaceId) ?? undefined,
      email: { in: emails },
      // A contact already in the status is left alone, so a repeat leaves `updatedAt` as it is.
      status: {
        notIn:
          reason === "bounce" ? ["bounced", "complained", "unsubscribed", "pending"] : [status],
      },
    },
    data: { status },
  })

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
  const { count } = await transaction.suppression.updateMany({
    where: { workspaceId, email: { in: emails }, reason: { in: weaker } },
    data: { reason, ...(eventId && { eventId }), ...(note && { note }) },
  })

  return count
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
  const where: Prisma.SuppressionWhereInput = {
    ...getVisibleWhere(workspaceId),
    ...(term && { email: { contains: escapeLikePattern(normalizeEmail(term)) } }),
    ...(reasons && reasons.length > 0 && { reason: { in: reasons } }),
  }

  const [data, total] = await Promise.all([
    db.suppression.findMany({
      where,
      select: SUPPRESSION_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...getPagination({ page, perPage }),
    }),
    db.suppression.count({ where }),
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
  const remaining = await transaction.suppression.findMany({
    where: { email },
    select: { workspaceId: true },
  })
  if (remaining.some(row => row.workspaceId === null)) return

  const covered = remaining.flatMap(row => row.workspaceId ?? [])
  if (workspaceId !== null && covered.includes(workspaceId)) return

  await transaction.contact.updateMany({
    where: {
      workspaceId: workspaceId ?? { notIn: covered },
      email,
      status: "bounced",
    },
    data: { status: "active" },
  })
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
  return await db.$transaction(async transaction => {
    // Locked first, so the reason read below is the one deleted: a creation that raises the row
    // commits before it or waits, and of two removals only the first finds the row.
    const [locked] = await transaction.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Suppression"
      WHERE "id" = ${id} AND ("workspaceId" = ${workspaceId} OR "workspaceId" IS NULL)
      FOR UPDATE`
    if (!locked) return

    const suppression = await transaction.suppression.delete({ where: { id } })

    const removal = await transaction.suppressionRemoval.create({
      data: {
        workspaceId: suppression.workspaceId,
        email: suppression.email,
        suppressionReason: suppression.reason,
        suppressedAt: suppression.createdAt,
        note,
        removedById: userId,
      },
    })

    if (suppression.reason === "complaint" && suppression.workspaceId !== null) {
      await transaction.contact.upsert({
        where: {
          workspaceId_email: { workspaceId: suppression.workspaceId, email: suppression.email },
        },
        create: {
          workspaceId: suppression.workspaceId,
          email: suppression.email,
          status: "complained",
        },
        update: {},
      })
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
  const { count } = await transaction.suppression.createMany({
    data: [{ workspaceId: targetWorkspaceId, sourceWorkspaceId: workspaceId, email, reason, note }],
    skipDuplicates: true,
  })

  const [row] = await transaction.$queryRaw<{ id: string; reason: SuppressionReason }[]>`
    SELECT "id", "reason"::text AS reason FROM "Suppression"
    WHERE "workspaceId" IS NOT DISTINCT FROM ${targetWorkspaceId} AND "email" = ${email}
    FOR UPDATE`
  if (!row) return

  return { ...row, created: count > 0 }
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

  return await db.$transaction(async transaction => {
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
    const reason = raised ? requested : locked.reason

    if (reason !== "manual") {
      await applySuppressionEffects(transaction, options.workspaceId, [email], reason)
    }

    const suppression = await transaction.suppression.findUniqueOrThrow({
      where: { id: locked.id },
      select: SUPPRESSION_SELECT,
    })
    return { suppression, created: locked.created }
  })
}
