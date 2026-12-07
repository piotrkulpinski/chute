import { parseMailbox } from "@chute/core/email"
import type { Stream } from "@chute/database/generated/client/enums"
import type { EventQueue, QueueMessage } from "./event-queue"

/**
 * SES event payloads for tests, in the shapes Amazon SES documents for event publishing
 * ("Examples of event data that Amazon SES publishes to Amazon SNS"). Every address is a fake
 * one on `example.com`, and every account id and ARN is a placeholder.
 */

interface MailOptions {
  sesMessageId: string
  /** Chute's message id, sent as the `message_id` tag. */
  messageId?: string
  to?: string
  /** The sender's address. */
  from?: string
}

interface FakeEventQueueOptions {
  /** How many times SQS has handed out each message, this receive included. Defaults to 1. */
  receiveCount?: number
  /** The stream whose account the queue stands in for. Defaults to the transactional one. */
  stream?: Stream
}

const SENDER = "hello@example.com"
const RECIPIENT = "reader@example.com"
const ACCOUNT_ID = "123456789012"
const SENT_AT = "2026-12-03T10:00:00.000Z"

/** The bare address of a recipient, which SES lists in a delivery, bounce or complaint. */
function getRecipientAddress(to: string) {
  return parseMailbox(to)?.address ?? to
}

function buildMail({ sesMessageId, messageId, to = RECIPIENT, from = SENDER }: MailOptions) {
  const domain = from.split("@")[1] ?? "example.com"

  return {
    timestamp: SENT_AT,
    source: `Chute <${from}>`,
    sourceArn: `arn:aws:ses:eu-central-1:${ACCOUNT_ID}:identity/${domain}`,
    sendingAccountId: ACCOUNT_ID,
    messageId: sesMessageId,
    destination: [to],
    headersTruncated: false,
    headers: [
      { name: "From", value: `Chute <${from}>` },
      { name: "To", value: to },
      { name: "Subject", value: "Reset your password" },
    ],
    commonHeaders: { from: [`Chute <${from}>`], to: [to], subject: "Reset your password" },
    tags: {
      "ses:configuration-set": ["chute-transactional"],
      "ses:source-ip": ["192.0.2.10"],
      "ses:from-domain": [domain],
      "ses:caller-identity": ["chute"],
      type: ["password-reset"],
      ...(messageId !== undefined && { message_id: [messageId] }),
    },
  }
}

/** A `Send` event: SES accepted the email. */
export function buildSendEvent(options: MailOptions) {
  return { eventType: "Send", mail: buildMail(options), send: {} }
}

/** A `Delivery` event: the receiving server accepted the email. */
export function buildDeliveryEvent(options: MailOptions, timestamp = "2026-12-03T10:00:02.000Z") {
  return {
    eventType: "Delivery",
    mail: buildMail(options),
    delivery: {
      timestamp,
      processingTimeMillis: 2000,
      recipients: [getRecipientAddress(options.to ?? RECIPIENT)],
      smtpResponse: "250 2.6.0 Message received",
      reportingMTA: "a1-23.smtp-out.eu-central-1.amazonses.com",
    },
  }
}

/** A `Bounce` event. `Permanent` is a hard bounce, `Transient` a soft one. */
export function buildBounceEvent(
  options: MailOptions,
  bounceType: "Permanent" | "Transient" | "Undetermined",
) {
  const permanent = bounceType === "Permanent"
  const to = getRecipientAddress(options.to ?? RECIPIENT)

  return {
    eventType: "Bounce",
    mail: buildMail(options),
    bounce: {
      feedbackId: "0102017abcdef012-34567890-abcd-ef01-2345-6789abcdef01-000000",
      bounceType,
      bounceSubType: permanent ? "General" : "MailboxFull",
      bouncedRecipients: [
        {
          emailAddress: to,
          action: "failed",
          status: permanent ? "5.1.1" : "4.2.2",
          diagnosticCode: permanent
            ? "smtp; 550 5.1.1 user unknown"
            : "smtp; 452 4.2.2 mailbox full",
        },
      ],
      timestamp: "2026-12-03T10:00:03.000Z",
      reportingMTA: "dsn; a1-23.smtp-out.eu-central-1.amazonses.com",
    },
  }
}

/** A `Complaint` event: the recipient marked the email as spam. */
export function buildComplaintEvent(options: MailOptions) {
  return {
    eventType: "Complaint",
    mail: buildMail(options),
    complaint: {
      feedbackId: "0102017abcdef012-fedcba98-7654-3210-fedc-ba9876543210-000000",
      complaintSubType: null,
      complainedRecipients: [{ emailAddress: getRecipientAddress(options.to ?? RECIPIENT) }],
      timestamp: "2026-12-03T11:00:00.000Z",
      userAgent: "Example Feedback Loop",
      complaintFeedbackType: "abuse",
      arrivalDate: "2026-12-03T10:59:58.000Z",
    },
  }
}

/** An event as SNS hands it to SQS without raw message delivery: wrapped in its envelope. */
export function wrapInSnsEnvelope(event: unknown, type = "Notification") {
  return {
    Type: type,
    MessageId: crypto.randomUUID(),
    TopicArn: `arn:aws:sns:eu-central-1:${ACCOUNT_ID}:chute-events`,
    Message: JSON.stringify(event),
    Timestamp: "2026-12-03T10:00:04.000Z",
    SignatureVersion: "1",
    Signature: "EXAMPLE",
    SigningCertURL: "https://sns.eu-central-1.amazonaws.com/SimpleNotificationService-example.pem",
    UnsubscribeURL: "https://sns.eu-central-1.amazonaws.com/?Action=Unsubscribe",
    ...(type === "SubscriptionConfirmation" && {
      SubscribeURL: "https://sns.eu-central-1.amazonaws.com/?Action=ConfirmSubscription",
    }),
  }
}

/**
 * A queue in memory that hands out the bodies it is given, and records what was deleted. Once
 * empty, a receive waits like a long poll until its signal aborts.
 */
export function createFakeEventQueue(
  bodies: unknown[],
  { receiveCount = 1, stream = "transactional" }: FakeEventQueueOptions = {},
) {
  const pending: QueueMessage[] = bodies.map((body, index) => ({
    id: `sqs-${index}`,
    receiptHandle: `receipt-${index}`,
    body: typeof body === "string" ? body : JSON.stringify(body),
    receiveCount,
  }))
  const deleted: string[] = []

  return {
    name: "test",
    stream,
    deleted,
    receive: async (signal: AbortSignal) => {
      if (pending.length > 0) return pending.splice(0)

      return await new Promise<QueueMessage[]>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
    },
    delete: async (receiptHandle: string) => {
      deleted.push(receiptHandle)
    },
  } satisfies EventQueue & { deleted: string[] }
}
