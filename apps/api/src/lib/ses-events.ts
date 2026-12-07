import type { SesEventInput, SesMailInput } from "@chute/database/events"
import { z } from "zod"

/**
 * Reads an SES event from the body of an SQS message. SES publishes through SNS, and SNS hands
 * SQS either its envelope, with the event as a JSON string in `Message`, or the event alone when
 * raw message delivery is on. Both arrive here. Event publishing names the type `eventType`, and
 * the older identity notifications name it `notificationType`, with the same fields.
 */

/** An SES event as its body describes it. The queue it arrived on adds the stream. */
type ParsedSesEvent = Omit<SesEventInput, "stream">

/** One of SNS's own messages, such as a subscription confirmation, which holds no SES event. */
interface SnsNotice {
  kind: "sns-notice"
  type: string
  topicArn?: string
  /** The link that confirms a subscription. SNS sends it on a `SubscriptionConfirmation`. */
  subscribeUrl?: string
}

/** What a queue message holds: an event to record, an SNS notice, or a reason to drop it. */
type SesNotification =
  | { kind: "event"; event: ParsedSesEvent }
  | { kind: "send"; mail: SesMailInput }
  | SnsNotice
  | { kind: "ignored"; reason: string }
  | { kind: "malformed"; reason: string }

const SNS_ENVELOPE = z.object({
  Type: z.string(),
  Message: z.string(),
  TopicArn: z.string().optional(),
  SubscribeURL: z.string().optional(),
})

const MAIL = z.object({
  messageId: z.string().min(1),
  timestamp: z.iso.datetime({ offset: true }),
  source: z.string(),
  destination: z.array(z.string()).default([]),
  commonHeaders: z.object({ subject: z.string().optional() }).optional(),
  tags: z.record(z.string(), z.array(z.string())).optional(),
})

const DELIVERY = z.object({
  timestamp: z.iso.datetime({ offset: true }),
  recipients: z.array(z.string()).default([]),
})

const RECIPIENT = z.object({
  emailAddress: z.string(),
  diagnosticCode: z.string().optional(),
})

const BOUNCE = z.object({
  bounceType: z.enum(["Permanent", "Transient", "Undetermined"]),
  bounceSubType: z.string().optional(),
  bouncedRecipients: z.array(RECIPIENT).default([]),
  timestamp: z.iso.datetime({ offset: true }),
})

const COMPLAINT = z.object({
  complainedRecipients: z.array(RECIPIENT).default([]),
  complaintFeedbackType: z.string().optional(),
  complaintSubType: z.string().nullish(),
  timestamp: z.iso.datetime({ offset: true }),
})

const SES_EVENT = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Send"), mail: MAIL }),
  z.object({ type: z.literal("Delivery"), mail: MAIL, delivery: DELIVERY }),
  z.object({ type: z.literal("Bounce"), mail: MAIL, bounce: BOUNCE }),
  z.object({ type: z.literal("Complaint"), mail: MAIL, complaint: COMPLAINT }),
])

const BOUNCE_TYPES = {
  Permanent: "permanent",
  Transient: "transient",
  Undetermined: "undetermined",
} as const

// The tag `sendMessage` puts on every send, which SES returns in `mail.tags`.
const MESSAGE_ID_TAG = "message_id"

// The tag the sending apps put on every send to name its template.
const TEMPLATE_TAG = "type"

function parseJson(text: string) {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function formatBounceReason(bounce: z.infer<typeof BOUNCE>) {
  const kind = `SES reported a ${bounce.bounceType.toLowerCase()} bounce`
  const subType = bounce.bounceSubType ? ` (${bounce.bounceSubType})` : ""
  const diagnostic = bounce.bouncedRecipients.find(recipient => recipient.diagnosticCode)

  return `${kind}${subType}${diagnostic ? `: ${diagnostic.diagnosticCode}` : "."}`
}

function formatComplaintReason(complaint: z.infer<typeof COMPLAINT>) {
  const feedback = complaint.complaintFeedbackType ?? complaint.complaintSubType
  return `The recipient reported the email as spam${feedback ? ` (${feedback})` : ""}.`
}

/**
 * The id that makes a redelivered event a duplicate. SES gives a delivery no id of its own, and
 * raw message delivery drops SNS's, so the id is built from what every redelivery repeats.
 */
function getExternalId(sesMessageId: string, type: string, timestamp: string) {
  return `ses:${sesMessageId}:${type}:${timestamp}`
}

/** What the event says about the email itself, for any app's send. */
function getMailInput(mail: z.infer<typeof MAIL>): SesMailInput {
  return {
    sesMessageId: mail.messageId,
    messageId: mail.tags?.[MESSAGE_ID_TAG]?.[0],
    from: mail.source,
    to: mail.destination[0] ?? "",
    subject: mail.commonHeaders?.subject ?? "",
    templateKey: mail.tags?.[TEMPLATE_TAG]?.[0],
    sentAt: new Date(mail.timestamp),
  }
}

/** Turns a parsed SES delivery, bounce or complaint into the input `recordSesEvent` takes. */
function getEventInput(
  event: Exclude<z.infer<typeof SES_EVENT>, { type: "Send" }>,
  payload: Record<string, unknown>,
) {
  const { mail } = event
  const base = {
    mail: getMailInput(mail),
    payload: payload as ParsedSesEvent["payload"],
  }

  switch (event.type) {
    case "Delivery":
      return {
        ...base,
        type: "delivery",
        externalId: getExternalId(mail.messageId, "delivery", event.delivery.timestamp),
        recipients: event.delivery.recipients,
        occurredAt: new Date(event.delivery.timestamp),
      } satisfies ParsedSesEvent

    case "Bounce":
      return {
        ...base,
        type: "bounce",
        externalId: getExternalId(mail.messageId, "bounce", event.bounce.timestamp),
        bounceType: BOUNCE_TYPES[event.bounce.bounceType],
        subType: event.bounce.bounceSubType,
        recipients: event.bounce.bouncedRecipients.map(recipient => recipient.emailAddress),
        statusReason: formatBounceReason(event.bounce),
        occurredAt: new Date(event.bounce.timestamp),
      } satisfies ParsedSesEvent

    case "Complaint":
      return {
        ...base,
        type: "complaint",
        externalId: getExternalId(mail.messageId, "complaint", event.complaint.timestamp),
        subType:
          event.complaint.complaintFeedbackType ?? event.complaint.complaintSubType ?? undefined,
        recipients: event.complaint.complainedRecipients.map(recipient => recipient.emailAddress),
        statusReason: formatComplaintReason(event.complaint),
        occurredAt: new Date(event.complaint.timestamp),
      } satisfies ParsedSesEvent
  }
}

/**
 * Reads one SQS message body. A delivery, a bounce or a complaint becomes an event, and a send
 * becomes the email it announces. Another SES event type (open, click, delivery delay) is
 * ignored, and SNS's own messages come back as notices. A body that is no SES event at all is
 * malformed.
 */
export function parseSesNotification(body: string): SesNotification {
  const parsed = parseJson(body)
  const envelope = SNS_ENVELOPE.safeParse(parsed)

  // A subscription confirmation or an unsubscribe notice carries no SES event.
  if (envelope.success && envelope.data.Type !== "Notification") {
    const { Type: type, TopicArn: topicArn, SubscribeURL: subscribeUrl } = envelope.data
    return { kind: "sns-notice", type, topicArn, subscribeUrl }
  }

  const payload = envelope.success ? parseJson(envelope.data.Message) : parsed
  if (!isRecord(payload)) return { kind: "malformed", reason: "The body is not a JSON object." }

  const type = payload.eventType ?? payload.notificationType
  if (typeof type !== "string") {
    return { kind: "malformed", reason: "The body names no SES event type." }
  }
  if (type !== "Send" && type !== "Delivery" && type !== "Bounce" && type !== "Complaint") {
    return { kind: "ignored", reason: `SES ${type} event` }
  }

  const event = SES_EVENT.safeParse({ ...payload, type })
  if (!event.success) {
    return { kind: "malformed", reason: `Invalid SES ${type} event: ${event.error.message}` }
  }

  if (event.data.type === "Send") return { kind: "send", mail: getMailInput(event.data.mail) }

  return { kind: "event", event: getEventInput(event.data, payload) }
}
