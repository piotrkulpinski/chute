import { findMailboxDomain, normalizeEmail, parseMailbox } from "@chute/core/email"
import { getStatusesBefore } from "@chute/core/message-status"
import { uniq } from "@underpin/utils"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import type { BounceType, EventType, Stream } from "./enums"
import { db } from "./index"
import { contacts, domains, events, messages, suppressions } from "./schema"
import { findSuppressionWorkspaceId } from "./suppression-checks"
import { applySuppressionEffects, raiseSuppressions } from "./suppressions"

type SesEventType = Extract<EventType, "delivery" | "bounce" | "complaint">

/** What SES says about the email an event is about, whichever app sent it. */
export interface SesMailInput {
  /** The id SES gave the email when it accepted it. */
  sesMessageId: string
  /**
   * Chute's message id from the tags the send carried. It finds the message when the event
   * arrives before the worker stored the SES id.
   */
  messageId?: string
  /** The `From` SES sent, such as `App <hello@example.com>`. */
  from: string
  /**
   * The first recipient: a bare address, or a mailbox with a display name such as
   * `=?UTF-8?B?6JKL?= <a@example.com>`.
   */
  to: string
  subject: string
  /** The sending app's name for the template, from its `type` tag. */
  templateKey?: string
  /** When SES accepted the email. */
  sentAt: Date
}

/** An SES delivery, bounce or complaint, read from the notification SES published. */
export interface SesEventInput {
  /** Stable across redeliveries of the event, so a duplicate is stored once. */
  externalId: string
  type: SesEventType
  bounceType?: BounceType
  /** SES's finer reason, such as `NoEmail` for a bounce or `abuse` for a complaint. */
  subType?: string
  mail: SesMailInput
  /** The addresses the event is about: the bounced or complaining recipients. */
  recipients: string[]
  /** Why the message ended up bounced or complained, for a person to read. */
  statusReason?: string
  occurredAt: Date
  /** The event as SES published it. */
  payload: Record<string, unknown>
  /** The stream whose SES account reported the event, named by the queue it arrived on. */
  stream: Stream
}

/** What recording an event did: stored it, or skipped it and why. */
type SesEventOutcome =
  | { status: "recorded"; eventId: string; messageId: string }
  | { status: "duplicate" }
  | { status: "unknown-message" }

/** What recording an SES `Send` event did: stored another app's send, or nothing. */
type SesSendOutcome =
  | { status: "recorded"; messageId: string }
  | { status: "duplicate" }
  | { status: "unknown-message" }

/** The message status and suppression one event leads to. */
interface EventEffect {
  messageStatus?: "delivered" | "bounced" | "complained"
  suppression?: "bounce" | "complaint"
}

const MESSAGE_SELECT = {
  id: messages.id,
  workspaceId: messages.workspaceId,
  to: messages.to,
  contactId: messages.contactId,
} as const

/**
 * A delivery moves the message only. A permanent bounce or a complaint also suppresses the
 * address and marks its contact. A transient or undetermined bounce is stored and changes
 * nothing: SES may still deliver, and suppressing on it would drop a reachable address.
 */
function getEventEffect({ type, bounceType }: SesEventInput): EventEffect {
  if (type === "delivery") return { messageStatus: "delivered" }
  if (type === "complaint") {
    return { messageStatus: "complained", suppression: "complaint" }
  }
  if (bounceType === "permanent") {
    return { messageStatus: "bounced", suppression: "bounce" }
  }

  return {}
}

/**
 * The message an event is about: the one SES gave this id, or else the one its tags name while
 * the worker has not yet stored the SES id. A tagged message stored under another SES id is a
 * different send, so it does not match.
 */
async function findEventMessage({ sesMessageId, messageId }: SesMailInput) {
  const [message] = await db
    .select(MESSAGE_SELECT)
    .from(messages)
    .where(eq(messages.sesMessageId, sesMessageId))
  if (message) return message
  if (messageId === undefined) return

  const [tagged] = await db
    .select(MESSAGE_SELECT)
    .from(messages)
    .where(and(eq(messages.id, messageId), isNull(messages.sesMessageId)))
  return tagged
}

/**
 * The workspace that lists the sender's domain. A domain two workspaces list attributes nothing,
 * since the email could belong to either. One workspace may list it on both streams.
 */
async function findSenderWorkspaceId(from: string) {
  const name = findMailboxDomain(from)
  if (name === undefined) return

  const matches = await db
    .selectDistinct({ workspaceId: domains.workspaceId })
    .from(domains)
    .where(sql`lower(${domains.name}) = lower(${name})`)
    .limit(2)
  if (matches.length === 1) return matches[0]?.workspaceId
}

/**
 * Stores an email another app sent through one of Chute's SES accounts, so the overview and the
 * messages log cover it. It belongs to the workspace that lists the sender's domain, to the
 * stream whose queue reported it, and to the day SES accepted it. An event of any type may arrive
 * first, so each one can store it, and the unique SES id keeps one row.
 */
async function storeExternalMessage(mail: SesMailInput, stream: Stream) {
  const workspaceId = await findSenderWorkspaceId(mail.from)
  if (workspaceId === undefined) return

  const recipient = parseMailbox(mail.to)

  const [inserted] = await db
    .insert(messages)
    .values({
      workspaceId,
      stream,
      to: normalizeEmail(recipient?.address ?? mail.to),
      toName: recipient?.name,
      from: mail.from,
      subject: mail.subject,
      templateKey: mail.templateKey,
      status: "sent",
      sesMessageId: mail.sesMessageId,
      attempts: 1,
      sentAt: mail.sentAt,
      createdAt: mail.sentAt,
    })
    .onConflictDoNothing({ target: messages.sesMessageId })
    .returning(MESSAGE_SELECT)
  // Two events may arrive together. Use the other event's message if it inserted first.
  return inserted ?? (await findEventMessage(mail))
}

/**
 * Records an SES `Send` event from a stream's queue. Chute stores its own sends before SES sees
 * them, so this only stores an email another app sent, when a workspace lists the sender's domain.
 */
export async function recordSesSend(mail: SesMailInput, stream: Stream): Promise<SesSendOutcome> {
  if (await findEventMessage(mail)) return { status: "duplicate" }

  const message = await storeExternalMessage(mail, stream)
  if (!message) return { status: "unknown-message" }

  return { status: "recorded", messageId: message.id }
}

/**
 * Stores an SES event against its message and applies what it means: the message's status, a
 * suppression, the contact's status and, on a complaint, its subscriptions. Everything happens
 * in one transaction keyed on the event's external id, so an event delivered twice is stored and
 * applied once. An event for an email another app sent is stored against that email
 * (`storeExternalMessage`) when a workspace lists the sender's domain, and skipped otherwise.
 */
export async function recordSesEvent(input: SesEventInput): Promise<SesEventOutcome> {
  const message =
    (await findEventMessage(input.mail)) ?? (await storeExternalMessage(input.mail, input.stream))
  if (!message) return { status: "unknown-message" }

  const { workspaceId } = message
  const { messageStatus, suppression } = getEventEffect(input)
  const listed = input.recipients.map(normalizeEmail)
  const recipients = uniq(listed.length > 0 ? listed : [message.to])

  return await db.transaction(async transaction => {
    let contactId = message.contactId
    if (contactId === null) {
      const [contact] = await transaction
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.email, message.to)))
      contactId = contact?.id ?? null
    }

    // Claim the event before changing the message or the recipient's preferences.
    const [event] = await transaction
      .insert(events)
      .values({
        workspaceId,
        messageId: message.id,
        contactId,
        externalId: input.externalId,
        type: input.type,
        stream: input.stream,
        bounceType: input.bounceType,
        subType: input.subType,
        payload: input.payload,
        occurredAt: input.occurredAt,
      })
      .onConflictDoNothing({ target: [events.workspaceId, events.externalId] })
      .returning({ id: events.id })
    if (!event) return { status: "duplicate" as const }

    if (messageStatus) {
      await transaction
        .update(messages)
        .set({ status: messageStatus, statusReason: input.statusReason ?? null })
        .where(
          and(
            eq(messages.id, message.id),
            inArray(messages.status, getStatusesBefore(messageStatus)),
          ),
        )
    }

    if (suppression) {
      // A bounce holds in every workspace, a complaint in this one. An address already
      // suppressed keeps its row, raised to this reason when it is stronger.
      const suppressionWorkspaceId = findSuppressionWorkspaceId(suppression, workspaceId)
      await transaction
        .insert(suppressions)
        .values(
          recipients.map(email => ({
            workspaceId: suppressionWorkspaceId,
            sourceWorkspaceId: workspaceId,
            email,
            reason: suppression,
            eventId: event.id,
          })),
        )
        .onConflictDoNothing()
      await raiseSuppressions(transaction, {
        workspaceId: suppressionWorkspaceId,
        emails: recipients,
        reason: suppression,
        eventId: event.id,
      })
      await applySuppressionEffects(transaction, workspaceId, recipients, suppression)
    }

    return { status: "recorded" as const, eventId: event.id, messageId: message.id }
  })
}
