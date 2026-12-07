import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SQSClient,
  type SQSClientConfig,
} from "@aws-sdk/client-sqs"
import type { Stream } from "@chute/database/generated/client/enums"
import { env, findReaderKeyPair } from "../env"

/** One message taken from a queue, until it is deleted or its visibility timeout runs out. */
export interface QueueMessage {
  id: string
  receiptHandle: string
  body: string
  /** How many times SQS has handed out this message, this receive included. */
  receiveCount: number
}

/**
 * A queue SES events arrive on. The consumer reaches SQS only through this, so the tests drive
 * it with a fake and never reach AWS.
 */
export interface EventQueue {
  /** Names the queue in logs. */
  name: string
  /** The stream whose SES account publishes to the queue, which every event it holds records. */
  stream: Stream
  /** Waits up to the long-poll limit for messages. Rejects when `signal` aborts. */
  receive(signal: AbortSignal): Promise<QueueMessage[]>
  /** Removes a handled message, so SQS never hands it out again. */
  delete(receiptHandle: string): Promise<void>
}

interface SqsEventQueueOptions {
  stream: Stream
  url: string
  credentials?: SQSClientConfig["credentials"]
}

// SQS's limits: ten messages per receive, and a long poll of at most 20 seconds.
const MAX_MESSAGES = 10
const WAIT_TIME_SECONDS = 20

// A message being handled stays hidden from other receivers this long. Handling a batch takes a
// few database writes, far below it.
const VISIBILITY_TIMEOUT_SECONDS = 60

// The region in an SQS queue URL, such as `eu-central-1` in
// `https://sqs.eu-central-1.amazonaws.com/123456789012/chute-events`.
const REGION_PATTERN = /(?:^|\.)([a-z]{2}(?:-[a-z]+)+-\d+)\.(?:queue\.)?amazonaws\.com$/

/** The AWS region a queue URL names, or undefined when it names none. */
export function findQueueRegion(url: string) {
  const host = URL.parse(url)?.hostname ?? ""
  return REGION_PATTERN.exec(host)?.[1]
}

/** A queue on Amazon SQS, read with long polling. */
function createSqsEventQueue({ stream, url, credentials }: SqsEventQueueOptions): EventQueue {
  const client = new SQSClient({ region: findQueueRegion(url), credentials })

  return {
    name: stream,
    stream,

    async receive(signal) {
      const { Messages = [] } = await client.send(
        new ReceiveMessageCommand({
          QueueUrl: url,
          MaxNumberOfMessages: MAX_MESSAGES,
          WaitTimeSeconds: WAIT_TIME_SECONDS,
          VisibilityTimeout: VISIBILITY_TIMEOUT_SECONDS,
          MessageSystemAttributeNames: ["ApproximateReceiveCount"],
        }),
        { abortSignal: signal },
      )

      return Messages.flatMap(({ MessageId, ReceiptHandle, Body, Attributes }) => {
        if (!MessageId || !ReceiptHandle) return []

        const receiveCount = Number(Attributes?.ApproximateReceiveCount ?? 1)
        return [{ id: MessageId, receiptHandle: ReceiptHandle, body: Body ?? "", receiveCount }]
      })
    },

    async delete(receiptHandle) {
      await client.send(new DeleteMessageCommand({ QueueUrl: url, ReceiptHandle: receiptHandle }))
    },
  }
}

/**
 * The queues the env configures, one per stream that has one, each read with its own stream's
 * reader key pair. Empty when none is set, which turns the consumer off, so local dev and the
 * tests never reach AWS. The env requires the marketing reader pair once the marketing stream is
 * on. Without the transactional reader pair, the AWS SDK resolves credentials from its usual
 * chain.
 */
export function getEventQueues(): EventQueue[] {
  const urls = {
    transactional: env.TRANSACTIONAL_SQS_QUEUE_URL,
    marketing: env.MARKETING_SQS_QUEUE_URL,
  } satisfies Record<Stream, string | undefined>

  return Object.entries(urls).flatMap(([name, url]) => {
    if (url === undefined) return []

    const stream = name as Stream
    return [createSqsEventQueue({ stream, url, credentials: findReaderKeyPair(env, stream) })]
  })
}
