import type { Stream } from "@chute/database/enums"
import { redactQueryError } from "@chute/database/errors"
import { recordSesEvent, recordSesSend } from "@chute/database/events"
import { getErrorMessage } from "@underpin/utils"
import type { EventQueue, QueueMessage } from "./event-queue"
import { recordSesEventOutcome, type SesEventOutcomeLabel } from "./metrics"
import { parseSesNotification } from "./ses-events"

/**
 * Reads SES events from every configured queue and records them. Each queue gets its own
 * long-polling loop. A message is deleted once it is handled, or once it can never be: a body
 * that is no SES event would otherwise come back until the queue's retention drops it. A
 * database error leaves the message on the queue, so SQS hands it out again after its
 * visibility timeout, until it has failed `MAX_RECEIVE_COUNT` times.
 */

interface EventConsumer {
  stop(): Promise<void>
}

// The pause after a failed receive, so an outage or a revoked key is not retried in a tight loop.
const RECEIVE_ERROR_DELAY_MS = 5000

// The receives after which a message that keeps failing is deleted. A queue's redrive policy
// moves it to a dead-letter queue first, at a `maxReceiveCount` of 5 or lower, and the
// dead-letter queue keeps the full body. This count is above that limit, so the delete only
// happens on a queue without one. With a 60 second visibility timeout, that is about ten minutes
// of retries.
const MAX_RECEIVE_COUNT = 10

/**
 * Parses one queue message body and records the event it holds, under the stream of the queue it
 * arrived on. Resolves once the message may leave the queue, and throws when it should come back.
 */
export async function ingestQueueMessage(
  body: string,
  stream: Stream,
): Promise<SesEventOutcomeLabel> {
  const notification = parseSesNotification(body)

  switch (notification.kind) {
    case "malformed":
      console.error(`Dropped a queue message that holds no SES event: ${notification.reason}`)
      return "malformed"

    case "sns-notice": {
      // Logged rather than fetched: confirming a subscription is a person's decision.
      const { type, topicArn = "an unknown topic", subscribeUrl } = notification
      const confirm = subscribeUrl ? `. Confirm it at ${subscribeUrl}` : ""
      console.warn(`Dropped an SNS ${type} message from ${topicArn}${confirm}`)
      return "ignored"
    }

    case "ignored":
      return "ignored"

    case "send":
      return (await recordSesSend(notification.mail, stream)).status

    case "event": {
      const { status } = await recordSesEvent({ ...notification.event, stream })
      if (status === "unknown-message") {
        const { sesMessageId } = notification.event.mail
        console.warn(`Skipped an SES event for unknown message ${sesMessageId}`)
      }

      return status
    }
  }
}

/** The SES message id and event type of a queue body, with no address in it. */
function describeEvent(body: string) {
  const notification = parseSesNotification(body)
  if (notification.kind === "send") return `SES send event for ${notification.mail.sesMessageId}`
  if (notification.kind !== "event") return notification.kind

  const { type, mail } = notification.event
  return `SES ${type} event for ${mail.sesMessageId}`
}

async function handleQueueMessage(queue: EventQueue, message: QueueMessage) {
  try {
    recordSesEventOutcome(await ingestQueueMessage(message.body, queue.stream))
  } catch (error) {
    if (message.receiveCount < MAX_RECEIVE_COUNT) {
      recordSesEventOutcome("error")
      console.error(
        `Event queue ${queue.name} failed on message ${message.id}`,
        redactQueryError(error),
      )
      return
    }

    // The body names recipients, so the log carries only ids. The body itself is lost.
    recordSesEventOutcome("poison")
    console.error(
      `Event queue ${queue.name} dropped message ${message.id} after ${message.receiveCount} failed receives (${describeEvent(message.body)}): ${getErrorMessage(redactQueryError(error))}`,
    )
  }

  try {
    await queue.delete(message.receiptHandle)
  } catch (error) {
    // The message comes back after its visibility timeout. An event it held is stored by then,
    // so the redelivery counts as a duplicate.
    console.error(
      `Event queue ${queue.name} could not delete message ${message.id}`,
      redactQueryError(error),
    )
  }
}

/** Takes one batch from the queue and handles it in order. Resolves with the batch size. */
export async function pollEventQueue(queue: EventQueue, signal: AbortSignal) {
  const messages = await queue.receive(signal)
  for (const message of messages) await handleQueueMessage(queue, message)

  return messages.length
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
async function wait(ms: number, signal: AbortSignal) {
  await new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })
}

async function runEventQueue(queue: EventQueue, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      await pollEventQueue(queue, signal)
    } catch (error) {
      if (signal.aborted) return

      console.error(
        `Event queue ${queue.name} receive failed: ${getErrorMessage(redactQueryError(error))}`,
      )
      await wait(RECEIVE_ERROR_DELAY_MS, signal)
    }
  }
}

/**
 * Starts one polling loop per queue. With no queue it starts nothing and says so, which is the
 * normal state in local dev and the tests. `stop` aborts the long polls and waits for the
 * batches in flight to finish.
 */
export function startEventConsumer(queues: EventQueue[]): EventConsumer {
  if (queues.length === 0) {
    console.info("No SES event queue is configured: the event consumer is off")
    return { stop: async () => {} }
  }

  const controller = new AbortController()
  const loops = queues.map(queue => runEventQueue(queue, controller.signal))
  console.info(`Event consumer started: ${queues.map(queue => queue.name).join(", ")}`)

  return {
    async stop() {
      controller.abort()
      await Promise.all(loops)
    },
  }
}
