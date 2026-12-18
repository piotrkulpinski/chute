import type { RejectReason } from "@chute/core/address-checks"
import { findMailboxDomain, hasControlCharacter } from "@chute/core/email"
import { listVerifiedTransactionalDomains } from "@chute/database/domains"
import {
  createTransactionalMessage,
  findMessage,
  findMessageByDedupeKey,
  hasDeliveredMessage,
} from "@chute/database/messages"
import { findTopicByKey } from "@chute/database/topics"
import type { findWorkspace } from "@chute/database/workspaces"
import { ORPCError } from "@orpc/server"
import { DAY_MS } from "@underpin/utils"
import { z } from "zod"
import { enqueueSendEmail, MAX_SCHEDULE_DAYS } from "../../jobs/send-email"
import { findRejectReason } from "../../lib/address-checks"
import { hasUnsubscribePlaceholder } from "../../lib/unsubscribe-links"
import { authedProcedure, workspaceMiddleware } from "../procedures"
import {
  ADDRESS_REJECTED_ERRORS,
  getAddressRejectedError,
  getNotFoundError,
  getUnknownTopicError,
} from "../rejections"
import { mailbox, messageOutput, workspaceInput } from "../schemas"

type SenderWorkspace = Pick<
  NonNullable<Awaited<ReturnType<typeof findWorkspace>>>,
  "id" | "transactionalFrom" | "publicDomain"
>

const sendProcedure = authedProcedure.meta({ scope: "send" })

const MAX_SCHEDULE_MS = MAX_SCHEDULE_DAYS * DAY_MS

/**
 * The `From` a send goes out with. The workspace's sender, set by a person, is used as it is. A
 * `from` in the request must sit on that sender's domain or on a verified transactional domain of
 * the workspace, so a key cannot send as another workspace or as an outside address.
 */
async function getSender(workspace: SenderWorkspace, requested: string | undefined) {
  const fallback = workspace.transactionalFrom ?? undefined
  if (requested === undefined) {
    if (fallback !== undefined) return fallback

    throw new ORPCError("BAD_REQUEST", {
      message: "Pass `from`, or set the workspace's transactional sender.",
    })
  }

  const ownDomains = new Set(await listVerifiedTransactionalDomains(workspace.id))
  const fallbackDomain = fallback === undefined ? undefined : findMailboxDomain(fallback)
  if (fallbackDomain !== undefined) ownDomains.add(fallbackDomain)

  const domain = findMailboxDomain(requested)
  if (domain === undefined || !ownDomains.has(domain)) {
    throw new ORPCError("FORBIDDEN", {
      message: "Send `from` an address on the workspace's sender domain or a verified domain.",
    })
  }

  return requested
}

/**
 * The topic a send names, or a 400 for a key the workspace does not have. A topic send carries
 * an unsubscribe link on the workspace's public domain, so it needs one.
 */
async function getTopic(workspace: SenderWorkspace, key: string) {
  const topic = await findTopicByKey(workspace.id, key)
  if (!topic) throw getUnknownTopicError(key)

  if (workspace.publicDomain === null) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Set the workspace's public domain first: a topic send links to it to unsubscribe.",
    })
  }

  return topic
}

/** The stored message, or the 422 its refused recipient answers on every repeat. */
function getSendAnswer<T extends { id: string; rejectReason: RejectReason | null }>(message: T) {
  if (message.rejectReason) throw getAddressRejectedError(message.rejectReason, message.id)
  return message
}

// Strict, so a field this version does not read answers 400 rather than being ignored: a caller
// relying on a check it names must not believe it ran.
const sendEmailInput = workspaceInput
  .extend({
    to: z
      .string()
      .trim()
      .min(1)
      .max(320)
      .describe(
        "The recipient's address. One no mail server accepts answers 422 `invalid_format`.",
      ),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(998)
      .refine(subject => !hasControlCharacter(subject), "Send the subject on one line."),
    html: z.string().min(1).optional().describe("The rendered HTML body."),
    text: z.string().min(1).optional().describe("The plain text body."),
    from: mailbox
      .optional()
      .describe(
        "Defaults to the workspace's transactional sender. Must sit on that sender's domain or a verified domain of the workspace.",
      ),
    replyTo: mailbox.optional().describe("Defaults to the workspace's transactional reply-to."),
    templateKey: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe("The app's name for the template, such as `password-reset`."),
    dedupeKey: z
      .string()
      .min(1)
      .max(255)
      .optional()
      .describe("A repeated key returns the message the first request stored, and sends nothing."),
    topic: z
      .string()
      .min(1)
      .optional()
      .describe(
        "A topic key. The email is skipped unless the contact is subscribed to the topic. An address without a contact gets the topic's default, and a contact when it is sent.",
      ),
    scheduledAt: z.coerce
      .date()
      .refine(
        date => date.getTime() <= Date.now() + MAX_SCHEDULE_MS,
        `Pick a \`scheduledAt\` at most ${MAX_SCHEDULE_DAYS} days ahead.`,
      )
      .optional()
      .describe(
        `When to send, as an ISO 8601 date-time at most ${MAX_SCHEDULE_DAYS} days ahead. A time that passed sends at once.`,
      ),
  })
  .strict()
  .refine(input => input.html !== undefined || input.text !== undefined, {
    message: "Send an `html` body, a `text` body or both.",
    path: ["html"],
  })
  .refine(
    input =>
      input.topic !== undefined ||
      (!hasUnsubscribePlaceholder(input.html) && !hasUnsubscribePlaceholder(input.text)),
    {
      message: "`{{unsubscribe_url}}` needs a `topic`: the link unsubscribes from it.",
      path: ["topic"],
    },
  )

export const emailsRouter = {
  send: sendProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/emails",
      successStatus: 202,
      operationId: "sendEmail",
      summary: "Send a transactional email",
      description: [
        "Stores the email and queues its send, then answers with the message before SES sees it.",
        "Read the outcome with `getEmail`.",
        "The recipient's address is checked first: one no mail server accepts, a domain without",
        "a mail server, a disposable email domain (checked only until the workspace delivered",
        "to the address once), or an address or domain blocked for every",
        "workspace answers 422 with the code `ADDRESS_REJECTED` and `data.reason`",
        "(`invalid_format`, `no_mail_host`, `disposable` or `blocked`). The email is stored",
        "`failed` with that `rejectReason`, its id in `data.messageId`, and never sent. Do not",
        "retry it: a repeat with the same `dedupeKey` answers the same 422.",
        "An address on the suppression list, or a contact not subscribed to the `topic` the",
        "body names, is stored as `skipped` with its `skipReason` and never sent. An unknown",
        "topic answers 400. A send with a `topic` carries `List-Unsubscribe` headers for",
        "one-click unsubscribe, and each `{{unsubscribe_url}}` in its bodies becomes the link to",
        "the recipient's unsubscribe page. It needs the workspace's public domain.",
        "A `scheduledAt` ahead holds the email `queued` until then, and the message carries",
        "it. Every check above runs when the request arrives, and the suppression list, the",
        "blocks and the topic are checked again at the send time. Needs the `send` scope.",
      ].join(" "),
    })
    .errors(ADDRESS_REJECTED_ERRORS)
    .input(sendEmailInput)
    .use(workspaceMiddleware)
    .output(messageOutput)
    .handler(async ({ input, context: { workspace } }) => {
      // A retry returns what the first request stored, even when the sender or the topic it named
      // changed since.
      const existing = await findMessageByDedupeKey(workspace.id, input.dedupeKey)
      if (existing) return getSendAnswer(existing)

      const from = await getSender(workspace, input.from)
      const topic = input.topic === undefined ? undefined : await getTopic(workspace, input.topic)
      // The disposable check guards an address's first mail from the workspace, such as a signup
      // email. Once a delivery reached it, its account's mail keeps flowing.
      const rejectReason = await findRejectReason(input.to, {
        checkDisposable: !(await hasDeliveredMessage(workspace.id, input.to)),
      })

      const { message } = await createTransactionalMessage({
        workspaceId: workspace.id,
        to: input.to,
        from,
        replyTo: input.replyTo ?? workspace.transactionalReplyTo ?? undefined,
        subject: input.subject,
        html: input.html,
        text: input.text,
        templateKey: input.templateKey,
        dedupeKey: input.dedupeKey,
        topic,
        rejectReason,
        // A time that passed sends at once, so only a time ahead counts as scheduled.
        scheduledAt:
          input.scheduledAt && input.scheduledAt.getTime() > Date.now()
            ? input.scheduledAt
            : undefined,
        enqueue: enqueueSendEmail,
      })

      // A request that raced this one with the same dedupe key may have stored a refusal first.
      return getSendAnswer(message)
    }),

  get: sendProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/emails/{id}",
      operationId: "getEmail",
      summary: "Get a sent email",
      description:
        "Its status, and the reason when it `failed` or was `skipped`. Needs the `send` scope.",
    })
    .input(workspaceInput.extend({ id: z.string().min(1).describe("The message's id.") }))
    .use(workspaceMiddleware)
    .output(messageOutput)
    .handler(async ({ input, context }) => {
      const message = await findMessage({ workspaceId: context.workspace.id, id: input.id })
      if (!message) throw getNotFoundError("email", input.id)

      return message
    }),
}
