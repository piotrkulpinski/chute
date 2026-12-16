import { findSafetyStopReason } from "@chute/core/deliverability"
import { getBroadcastLinks, getBroadcastSafetyCounts } from "@chute/database/broadcast-results"
import {
  BROADCAST_MESSAGE_MAX_ATTEMPTS,
  failStaleBroadcastAttempts,
  findNextBroadcastRetryAt,
  finishBroadcast,
  listDueBroadcastMessageIds,
  listDueBroadcasts,
  listSendingBroadcasts,
  releaseBroadcastMessage,
  UNCONFIRMED_SEND_REASON,
} from "@chute/database/broadcast-sends"
import { findBroadcast, pauseBroadcast } from "@chute/database/broadcasts"
import { redactQueryError } from "@chute/database/errors"
import {
  markMessageFailed,
  markMessageSent,
  recordMessageError,
  startMessageAttempt,
} from "@chute/database/messages"
import { findWorkspace, findWorkspaceTokenSecret } from "@chute/database/workspaces"
import {
  type EmailMessage,
  type EmailSendResult,
  type EmailTransport,
  isRetryable,
} from "@underpin/email"
import { MINUTE_MS } from "@underpin/utils"
import { z } from "zod"
import { ALERT_SENDERS, type AlertSender, sendAlert } from "../lib/alerts"
import { startBroadcast } from "../lib/broadcast-sending"
import type { CopyLinks } from "../lib/click-links"
import { STREAM_OFF_REASONS, STREAM_TRANSPORTS } from "../lib/email-transport"
import { defineJob, enqueue, isStoppingJobs } from "../lib/jobs"
import {
  getMarketingAccountState,
  MARKETING_RATE_LIMITER,
  type MarketingAccountState,
  type RateLimiter,
} from "../lib/send-rate"
import { getBroadcastUrl } from "./notify-broadcast-approval"
import {
  formatSendError,
  getEmailMessage,
  getTopicUnsubscribe,
  sendWithTimeout,
} from "./send-email"

/**
 * Sends a broadcast's frozen copies through the marketing stream. A tick every minute starts the
 * broadcasts that are due and keeps a send job queued for each one sending. One send job runs
 * per broadcast at a time (`stately` with the broadcast id as the key), takes the copies whose
 * attempt is due, at the account's rate, and queues its successor before it ends.
 *
 * A run checks the broadcast's rates before each chunk of copies, and the safety stop pauses a
 * broadcast whose hard bounce or complaint rate passed its line (`BROADCAST_SAFETY_STOP`).
 *
 * A copy goes out at most once. A run that stops between claiming a copy and storing SES's answer
 * leaves it claimed with no error, and the next run fails it as unconfirmed rather than risk a
 * second copy. An answer SES did not confirm in time fails the same way.
 */

type SendBroadcastInput = z.infer<typeof SEND_BROADCAST_INPUT>

/** What one copy's attempt came to. */
type CopyOutcome =
  /** Sent, failed for good, skipped, or left for a retry: the run goes on. */
  | { kind: "next" }
  /**
   * Nothing can send: SES paused the account, or the stream or the workspace lost what every copy
   * needs. The copy goes back to the queue, the run stops and the broadcast pauses.
   */
  | { kind: "paused"; reason: string }

export interface SendBroadcastOptions {
  /** The marketing stream's transport. Null when the stream is off. */
  transport?: EmailTransport | null
  limiter?: RateLimiter
  senders?: AlertSender[]
  /** The marketing account's rate and status. A test answers its own. */
  getAccountState?: () => Promise<MarketingAccountState>
  /** How long one run sends before it hands over to its successor. */
  runMs?: number
  /** Queues the run that goes on with the broadcast. A test records it instead. */
  enqueueNext?: (input: SendBroadcastInput, startAfter?: Date) => Promise<unknown>
}

/** How a send run ended. */
export type SendRunResult = "idle" | "sent" | "paused" | "continued"

const SEND_BROADCAST_INPUT = z.object({ workspaceId: z.string(), broadcastId: z.string() })

// SES answers these when it paused the account's sending. `isRetryable` retries them, but a
// broadcast stops on them: its queue waits for a person rather than burning retries.
const PAUSED_PROVIDER_CODES = new Set(["SendingPausedException", "AccountSuspendedException"])

// A run hands over well inside the queue's `expireInSeconds`, so it is never reclaimed while it
// still sends.
const RUN_MS = 2 * MINUTE_MS

// The copies one query takes. A run asks again until none is due.
const CHUNK_SIZE = 100

// A run that finds copies claimed by a run still waiting for SES looks again after this.
const STALE_CHECK_DELAY_MS = MINUTE_MS

/** Whether SES refused the copy because it paused the account. */
function isPausedResult(result: EmailSendResult) {
  return result.status !== "accepted" && PAUSED_PROVIDER_CODES.has(result.error.providerCode ?? "")
}

const NO_LINK_DOMAIN_REASON =
  "The workspace has no marketing domain, which the links of each copy need."

/**
 * What every copy of the broadcast needs to fill its links: the marketing domain, the token
 * secret and how many links the broadcast lists. Undefined when the workspace lost either.
 */
async function findCopyLinks(workspaceId: string, broadcastId: string) {
  const [workspace, secret, links] = await Promise.all([
    findWorkspace(workspaceId),
    findWorkspaceTokenSecret(workspaceId),
    getBroadcastLinks(broadcastId),
  ])
  if (!workspace?.marketingDomain || secret === undefined) return

  return { domain: workspace.marketingDomain, secret, count: links.length }
}

/** Hands the copy back without spending its attempt, and stops the run with the reason. */
async function pauseOnCopy(messageId: string, reason: string): Promise<CopyOutcome> {
  await releaseBroadcastMessage(messageId, reason)
  return { kind: "paused", reason }
}

/**
 * The transport's answer, or an unconfirmed one when it throws: SES may have taken the copy, so
 * it is never sent again. The copy keeps a generic reason, since the error may carry connection
 * details a key holder must not read, and the log keeps the error itself.
 */
async function sendCopy(transport: EmailTransport, email: EmailMessage): Promise<EmailSendResult> {
  try {
    return await sendWithTimeout(transport, email)
  } catch (error) {
    console.error(`The send of ${String(email.tags?.message_id)} threw`, redactQueryError(error))
    return {
      status: "ambiguous",
      error: { code: "send-unconfirmed", message: "The transport failed before SES answered." },
    }
  }
}

/**
 * One attempt at one copy of a broadcast, as `sendMessage` makes for a transactional email, with
 * three differences: a problem every copy shares (SES paused, the stream off, the marketing domain
 * gone) pauses the broadcast with the copy still queued, an unconfirmed answer fails the copy
 * rather than retrying it, and a retry waits in the broadcast's own queue.
 */
async function sendBroadcastCopy(
  messageId: string,
  transport: EmailTransport | null,
  links: CopyLinks,
  pace: () => Promise<void> = async () => {},
): Promise<CopyOutcome> {
  const message = await startMessageAttempt(messageId)
  if (!message) return { kind: "next" }

  if (transport === null) return await pauseOnCopy(message.id, STREAM_OFF_REASONS.marketing)

  const unsubscribe = await getTopicUnsubscribe(message)
  if ("reason" in unsubscribe) {
    // Only a deleted contact is this copy's own problem. Any other reason stops every copy.
    if (message.contactId !== null) return await pauseOnCopy(message.id, unsubscribe.reason)

    await markMessageFailed(message.id, unsubscribe.reason)
    return { kind: "next" }
  }

  // Only a copy that reaches SES waits its turn: a skipped one costs the account nothing.
  await pace()
  const result = await sendCopy(transport, getEmailMessage(message, unsubscribe.url, links))

  if (result.status === "accepted") {
    await markMessageSent(message.id, result.messageId)
    return { kind: "next" }
  }

  const reason = formatSendError(result.error)

  if (isPausedResult(result)) {
    return await pauseOnCopy(message.id, `SES paused the marketing account's sending: ${reason}`)
  }

  if (result.status === "ambiguous") {
    await markMessageFailed(message.id, `${UNCONFIRMED_SEND_REASON} The last error: ${reason}`)
    return { kind: "next" }
  }

  if (!isRetryable(result)) {
    await markMessageFailed(message.id, reason)
    return { kind: "next" }
  }

  if (message.attempts >= BROADCAST_MESSAGE_MAX_ATTEMPTS) {
    await markMessageFailed(message.id, `Every retry failed. The last error: ${reason}`)
    return { kind: "next" }
  }

  await recordMessageError(message.id, reason)
  return { kind: "next" }
}

/** Pauses the broadcast and tells the alert channels, which may fail without stopping the pause. */
async function pauseSend(
  { workspaceId, broadcastId }: SendBroadcastInput,
  reason: string,
  senders: AlertSender[],
) {
  const move = await pauseBroadcast({ workspaceId, id: broadcastId }, reason)
  if (!("broadcast" in move)) return

  const workspace = await findWorkspace(workspaceId)
  const text = [
    `${workspace?.name ?? workspaceId}: the broadcast "${move.broadcast.subject}" paused. ${reason}`,
    "Its queued copies wait. Resume it in the web app once the cause is fixed.",
    workspace ? getBroadcastUrl(workspace.slug, broadcastId) : undefined,
  ]
    .filter(Boolean)
    .join("\n")

  try {
    await sendAlert(senders, text)
  } catch (error) {
    console.error(`The pause alert of ${broadcastId} failed`, redactQueryError(error))
  }
}

/**
 * Pauses the broadcast when its rates passed the safety stop's lines, and answers whether it did.
 * It stays paused until a person resumes it.
 */
async function checkSafetyStop(input: SendBroadcastInput, senders: AlertSender[]) {
  const reason = findSafetyStopReason(await getBroadcastSafetyCounts(input.broadcastId))
  if (reason === undefined) return false

  await pauseSend(input, reason, senders)
  return true
}

/**
 * One run of a broadcast's send: fails the copies a crashed run left unconfirmed, then sends the
 * due copies at the account's rate until none is due or the run's time is up. It hands over to a
 * successor when copies remain, and marks the broadcast `sent` when none is queued.
 */
export async function runBroadcastSend(
  input: SendBroadcastInput,
  {
    transport = STREAM_TRANSPORTS.marketing ?? null,
    limiter = MARKETING_RATE_LIMITER,
    senders = ALERT_SENDERS,
    getAccountState = getMarketingAccountState,
    runMs = RUN_MS,
    enqueueNext = enqueueSendBroadcast,
  }: SendBroadcastOptions = {},
): Promise<SendRunResult> {
  const { workspaceId, broadcastId } = input
  const broadcast = await findBroadcast({ workspaceId, id: broadcastId })
  if (broadcast?.status !== "sending") return "idle"

  await failStaleBroadcastAttempts(broadcastId)

  const account = await getAccountState()
  if (!account.isSendingEnabled) {
    await pauseSend(input, "SES paused the marketing account's sending.", senders)
    return "paused"
  }

  const links = await findCopyLinks(workspaceId, broadcastId)
  if (!links) {
    await pauseSend(input, NO_LINK_DOMAIN_REASON, senders)
    return "paused"
  }

  const deadline = Date.now() + runMs

  async function pace() {
    await limiter.wait(account.sendRate)
  }

  while (Date.now() < deadline) {
    // A drain gives a run 30 seconds. The tick queues the next run once the API is back.
    if (isStoppingJobs()) return "continued"

    // A person may pause or cancel the broadcast while the run sends. Its copies then wait.
    const current = await findBroadcast({ workspaceId, id: broadcastId })
    if (current?.status !== "sending") return "idle"

    if (await checkSafetyStop(input, senders)) return "paused"

    const ids = await listDueBroadcastMessageIds(broadcastId, CHUNK_SIZE)
    if (ids.length === 0) break

    for (const id of ids) {
      const outcome = await sendBroadcastCopy(id, transport, links, pace)

      if (outcome.kind === "paused") {
        await pauseSend(input, outcome.reason, senders)
        return "paused"
      }
      if (Date.now() >= deadline || isStoppingJobs()) break
    }
  }

  if (Date.now() >= deadline) {
    await enqueueNext(input)
    return "continued"
  }

  if (await finishBroadcast(broadcastId)) return "sent"

  // Only retries, or copies a run still waits on, are left: look again when the first is due.
  const retryAt = await findNextBroadcastRetryAt(broadcastId)
  await enqueueNext(input, retryAt ?? new Date(Date.now() + STALE_CHECK_DELAY_MS))
  return "continued"
}

// Three retries a minute apart: a run that throws, such as on a lost database connection, starts
// again from the queue, which holds every copy's state.
const sendBroadcastJob = defineJob({
  name: "broadcasts.send",
  input: SEND_BROADCAST_INPUT,
  retry: { retryLimit: 3, retryDelay: 60, retryBackoff: false, expireInSeconds: 600 },
  policy: "stately",
  handler: async input => {
    await runBroadcastSend(input)
  },
})

/**
 * Queues a run of the broadcast's send. The queue keeps one run waiting and one running per
 * broadcast, so a second call while one waits adds nothing.
 */
export async function enqueueSendBroadcast(input: SendBroadcastInput, startAfter?: Date) {
  return await enqueue(sendBroadcastJob, input, {
    singletonKey: input.broadcastId,
    ...(startAfter && { startAfter }),
  })
}

/**
 * The sender's tick: starts every due broadcast, then keeps a run queued for each one sending,
 * so a send whose run died picks up again within a minute.
 */
async function tickBroadcasts() {
  for (const due of await listDueBroadcasts()) {
    try {
      await startBroadcast(due.workspaceId, due.id)
    } catch (error) {
      console.error(`Broadcast ${due.id} could not start`, redactQueryError(error))
    }
  }

  for (const sending of await listSendingBroadcasts()) {
    await enqueueSendBroadcast({ workspaceId: sending.workspaceId, broadcastId: sending.id })
  }
}

defineJob({
  name: "broadcasts.tick",
  input: z.object({}),
  retry: { retryLimit: 0, retryDelay: 60, retryBackoff: false, expireInSeconds: 300 },
  schedule: "* * * * *",
  handler: tickBroadcasts,
})
