import type { Stream } from "@chute/database/generated/client/enums"
import { createSesTransport, type EmailTransport } from "@underpin/email"
import { env, findSenderKeyPair, isLocalStage } from "../env"
import { createFakeSesTransport } from "./fake-ses"

/**
 * The transport of each stream. A stream without one is off, and its sends fail with
 * `STREAM_OFF_REASONS`: they never fall back to the other stream's account.
 */
export type StreamTransports = Record<Stream, EmailTransport | undefined>

/** Why a send on a stream that is off fails, for a person reading the message. */
export const STREAM_OFF_REASONS: Record<Stream, string> = {
  transactional: "The transactional stream is off: set TRANSACTIONAL_SES_REGION.",
  marketing:
    "The marketing stream is off: set MARKETING_SES_REGION and the marketing keys to send marketing email.",
}

const STREAM_SES_SETTINGS = {
  transactional: {
    region: env.TRANSACTIONAL_SES_REGION,
    configurationSet: env.TRANSACTIONAL_SES_CONFIGURATION_SET,
  },
  marketing: {
    region: env.MARKETING_SES_REGION,
    configurationSet: env.MARKETING_SES_CONFIGURATION_SET,
  },
} satisfies Record<Stream, { region?: string; configurationSet?: string }>

/**
 * The stream's transport, sending with the key pair `findSenderKeyPair` picks. The env requires
 * the marketing reader pair once the marketing region is set, so the AWS SDK's own credential
 * chain never picks that account. Without a region, local dev and the tests get the fake
 * transport and a deployed stage gets none: the env refuses a deployed stage without the
 * transactional region.
 */
function createStreamTransport(stream: Stream): EmailTransport | undefined {
  const { region, configurationSet } = STREAM_SES_SETTINGS[stream]

  if (region === undefined) {
    if (!isLocalStage(env.NODE_ENV)) return

    console.warn(
      `${stream.toUpperCase()}_SES_REGION is unset: ${stream} emails go to the fake SES transport`,
    )
    return createFakeSesTransport({ name: stream, log: true })
  }

  return createSesTransport({
    region,
    configurationSet,
    credentials: findSenderKeyPair(env, stream),
  })
}

/**
 * Where each stream's emails go: its own SES account with its send-only key pair when one is
 * set, or the fake transport when no region is set in local dev and the tests, so they never
 * reach AWS. A deployed stage without the marketing region has the marketing stream off.
 */
export const STREAM_TRANSPORTS: StreamTransports = {
  transactional: createStreamTransport("transactional"),
  marketing: createStreamTransport("marketing"),
}
