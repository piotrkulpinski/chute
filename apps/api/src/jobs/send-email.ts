import type { Transaction } from "@chute/database"
import {
  markMessageFailed,
  markMessageSent,
  recordMessageError,
  startMessageAttempt,
} from "@chute/database/messages"
import {
  type EmailErrorDetails,
  type EmailMessage,
  type EmailSendResult,
  type EmailTransport,
  isRetryable,
} from "@underpin/email"
import { SECOND_MS } from "@underpin/utils"
import { sql } from "drizzle-orm"
import { fromDrizzle } from "pg-boss"
import { z } from "zod"
import { type CopyLinks, fillClickUrls } from "../lib/click-links"
import {
  STREAM_OFF_REASONS,
  STREAM_TRANSPORTS,
  type StreamTransports,
} from "../lib/email-transport"
import { defineJob, enqueue, type JobDefinition, type JobRun } from "../lib/jobs"
import {
  fillUnsubscribeUrl,
  getMessageUnsubscribeLink,
  getUnsubscribeHeaders,
} from "../lib/unsubscribe-links"

/**
 * Sends one stored message through its stream's SES account, retrying what SES may accept later.
 * A message on a stream that is off fails with the reason and never reaches another account.
 */

type SendingMessage = NonNullable<Awaited<ReturnType<typeof startMessageAttempt>>>

type SendEmailInput = z.infer<typeof SEND_EMAIL_INPUT>

interface SendEmailJobOptions {
  name: string
  retry: JobDefinition<SendEmailInput>["retry"]
  transports: StreamTransports
}

const SEND_EMAIL_INPUT = z.object({ messageId: z.string() })

/** How far ahead `POST /emails` may schedule a send. */
export const MAX_SCHEDULE_DAYS = 30

/**
 * How long a send waits for SES. Well under the queue's `expireInSeconds`, so a hung call ends
 * as a retryable refusal rather than a reclaimed job that skips the final failure hook.
 */
const SES_TIMEOUT_MS = 60 * SECOND_MS

const TIMED_OUT: EmailSendResult = {
  status: "ambiguous",
  error: {
    code: "send-unconfirmed",
    message: `Amazon SES did not answer within ${SES_TIMEOUT_MS / SECOND_MS} seconds.`,
  },
}

export function formatSendError({ code, providerCode, message }: EmailErrorDetails) {
  return `${code}${providerCode === undefined ? "" : ` (${providerCode})`}: ${message}`
}

/**
 * The email as SES receives it. A send for a topic carries its unsubscribe link: in the
 * `List-Unsubscribe` headers, and in place of every `{{unsubscribe_url}}` in its bodies. A
 * broadcast's copy takes its bodies from the broadcast, and given `links`, fills each link
 * placeholder with the reader's own click redirect.
 */
export function getEmailMessage(
  message: SendingMessage,
  unsubscribeUrl: string | undefined,
  links?: CopyLinks,
): EmailMessage {
  function fill(body: string | null) {
    if (body === null) return
    const tracked = links ? fillClickUrls(body, message.id, links) : body
    return unsubscribeUrl === undefined ? tracked : fillUnsubscribeUrl(tracked, unsubscribeUrl)
  }

  const envelope = {
    from: message.from,
    to: message.to,
    replyTo: message.replyTo ?? undefined,
    subject: message.subject,
    // SES events carry the tags, so an event can be traced to its message and workspace.
    tags: { message_id: message.id, workspace_id: message.workspaceId },
    ...(unsubscribeUrl !== undefined && { headers: getUnsubscribeHeaders(unsubscribeUrl) }),
  }

  const html = fill(message.html ?? message.broadcast?.html ?? null)
  const text = fill(message.text ?? message.broadcast?.text ?? null)
  if (html !== undefined) return { ...envelope, html, text }

  return { ...envelope, text: text ?? "" }
}

/** The unsubscribe link a send for a topic carries. Nothing for a send without a topic. */
export async function getTopicUnsubscribe(message: SendingMessage) {
  const { topicId } = message
  if (topicId === null) return { url: undefined }

  return await getMessageUnsubscribeLink({ ...message, topicId })
}

/**
 * The transport's answer, or `TIMED_OUT` after `SES_TIMEOUT_MS`. A throw from the transport
 * still rejects, so it reaches the final failure hook instead of passing for a timeout.
 */
export async function sendWithTimeout(transport: EmailTransport, email: EmailMessage) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<EmailSendResult>(resolve => {
    timer = setTimeout(() => resolve(TIMED_OUT), SES_TIMEOUT_MS)
  })

  try {
    return await Promise.race([transport.send(email), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * One attempt at a message. A message that is no longer queued is left alone, so a job that
 * runs twice sends once. A refusal worth retrying throws, which makes pg-boss retry the job with
 * backoff, until the final attempt marks the message `failed`. Any other refusal marks it
 * `failed` at once. Either way the reason is kept on the message.
 */
export async function sendMessage(
  messageId: string,
  run: Pick<JobRun, "isFinalAttempt">,
  transports: StreamTransports = STREAM_TRANSPORTS,
) {
  const message = await startMessageAttempt(messageId)
  if (!message) return

  const transport = transports[message.stream]
  if (transport === undefined) {
    await markMessageFailed(message.id, STREAM_OFF_REASONS[message.stream])
    return
  }

  const unsubscribe = await getTopicUnsubscribe(message)
  if ("reason" in unsubscribe) {
    await markMessageFailed(message.id, unsubscribe.reason)
    return
  }

  const result = await sendWithTimeout(transport, getEmailMessage(message, unsubscribe.url))

  if (result.status === "accepted") {
    // At least once: when SES accepted and this write fails, the retry sends a second copy.
    await markMessageSent(message.id, result.messageId)
    return
  }

  const reason = formatSendError(result.error)

  if (!isRetryable(result)) {
    await markMessageFailed(message.id, reason)
    return
  }

  if (run.isFinalAttempt) {
    await markMessageFailed(message.id, `Every retry failed. The last error: ${reason}`)
    return
  }

  await recordMessageError(message.id, reason)
  throw new Error(`The send of ${message.id} will be retried: ${reason}`)
}

/**
 * Marks the message `failed` when the final attempt threw for a reason other than a refusal. The
 * reason stays generic: the error may carry database or connection details a key holder must not
 * read, and the job runner already logs it in full.
 */
async function failStoppedSend(data: unknown) {
  const input = SEND_EMAIL_INPUT.safeParse(data)
  if (!input.success) return

  await markMessageFailed(input.data.messageId, "The send stopped with an internal error.")
}

/** A send queue's definition. The app declares one, and a test may declare its own. */
export function createSendEmailJob({
  name,
  retry,
  transports,
}: SendEmailJobOptions): JobDefinition<SendEmailInput> {
  return {
    name,
    input: SEND_EMAIL_INPUT,
    retry,
    handler: ({ messageId }, run) => sendMessage(messageId, run, transports),
    onFinalFailure: failStoppedSend,
  }
}

/**
 * Six retries, a minute apart and doubling, span about one to two hours: long enough to outlast
 * an SES throttle or a short outage.
 */
const sendEmailJob = defineJob(
  createSendEmailJob({
    name: "email.send",
    retry: { retryLimit: 6, retryDelay: 60, retryBackoff: true, expireInSeconds: 300 },
    transports: STREAM_TRANSPORTS,
  }),
)

/**
 * Queues the send of a stored message, inside the transaction that stored it. A scheduled send
 * waits for `startAfter`. pg-boss deletes a job still waiting at its retention, counted from
 * `startAfter` (14 days by default), and `emails.test.ts` fails when a send scheduled at
 * `MAX_SCHEDULE_DAYS` would be deleted before it and its retries run.
 */
export async function enqueueSendEmail(
  transaction: Transaction,
  messageId: string,
  startAfter?: Date,
) {
  return await enqueue(
    sendEmailJob,
    { messageId },
    { db: fromDrizzle(transaction, sql), startAfter },
  )
}
