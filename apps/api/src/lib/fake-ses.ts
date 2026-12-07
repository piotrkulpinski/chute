import type { EmailMessage, EmailSendResult, EmailTransport } from "@underpin/email"

/** A refusal the fake answers with, in the shape the SES transport answers one. */
type FakeFailure = Exclude<EmailSendResult, { status: "accepted" }>

/** An email the fake accepted, with the id it answered. */
interface FakeSentEmail {
  messageId: string
  message: EmailMessage
}

interface FakeSesTransport extends EmailTransport {
  /** Every email accepted since the fake was made or last reset, oldest first. */
  readonly sent: readonly FakeSentEmail[]
  /** Answers the next sends with these refusals, one each, then accepts again. */
  failNext(...failures: FakeFailure[]): void
  /** Forgets the recorded sends and the refusals still waiting. */
  reset(): void
}

interface FakeSesTransportOptions {
  /** Names the stream the fake stands in for, in its log lines. */
  name?: string
  /** Prints one line per accepted email, so local dev shows what would have gone out. */
  log?: boolean
}

/** A refusal SES answers for good, such as an unverified sender. */
export const PERMANENT_FAILURE: FakeFailure = {
  status: "rejected",
  error: {
    code: "ses-rejected",
    message: "Amazon SES refused the email.",
    httpStatusCode: 400,
    providerCode: "MessageRejected",
  },
}

/** A refusal worth retrying: SES throttled the send. */
export const TRANSIENT_FAILURE: FakeFailure = {
  status: "rejected",
  error: {
    code: "throttled",
    message: "Amazon SES throttled the send.",
    httpStatusCode: 429,
    providerCode: "ThrottlingException",
  },
}

/**
 * A stand-in for `createSesTransport` that reaches no AWS account. It records what it accepts
 * and can be told to refuse, so tests and local dev exercise every outcome of a send.
 */
export function createFakeSesTransport({ name, log = false }: FakeSesTransportOptions = {}) {
  const label = name === undefined ? "Fake SES" : `Fake ${name} SES`
  const sent: FakeSentEmail[] = []
  const failures: FakeFailure[] = []

  async function send(message: EmailMessage): Promise<EmailSendResult> {
    const failure = failures.shift()
    if (failure) return failure

    const messageId = `fake-${crypto.randomUUID()}`
    sent.push({ messageId, message })
    if (log) console.info(`${label} accepted "${message.subject}" to ${String(message.to)}`)

    return { status: "accepted", messageId }
  }

  return {
    sent,
    send,
    failNext: (...next: FakeFailure[]) => failures.push(...next),
    reset: () => {
      sent.length = 0
      failures.length = 0
    },
  } satisfies FakeSesTransport
}
