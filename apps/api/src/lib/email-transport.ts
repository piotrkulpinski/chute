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

function createTransactionalTransport(): EmailTransport {
  const {
    TRANSACTIONAL_SES_REGION: region,
    TRANSACTIONAL_SES_CONFIGURATION_SET: configurationSet,
  } = env

  if (region === undefined) {
    console.warn("TRANSACTIONAL_SES_REGION is unset: emails go to the fake SES transport")
    return createFakeSesTransport({ name: "transactional", log: true })
  }

  return createSesTransport({
    region,
    configurationSet,
    credentials: findSenderKeyPair(env, "transactional"),
  })
}

/**
 * The marketing account's transport. It always sends with a marketing key pair, which the env
 * requires once the region is set, so the AWS SDK's own credential chain never picks an account.
 */
function createMarketingTransport(): EmailTransport | undefined {
  const { MARKETING_SES_REGION: region, MARKETING_SES_CONFIGURATION_SET: configurationSet } = env

  if (region === undefined) {
    if (!isLocalStage(env.NODE_ENV)) return

    console.warn("MARKETING_SES_REGION is unset: marketing emails go to the fake SES transport")
    return createFakeSesTransport({ name: "marketing", log: true })
  }

  return createSesTransport({
    region,
    configurationSet,
    credentials: findSenderKeyPair(env, "marketing"),
  })
}

/**
 * Where each stream's emails go: its own SES account with its send-only key pair when one is
 * set, or the fake transport when no region is set in local dev and the tests, so they never
 * reach AWS. A deployed stage without the marketing region has the marketing stream off.
 */
export const STREAM_TRANSPORTS: StreamTransports = {
  transactional: createTransactionalTransport(),
  marketing: createMarketingTransport(),
}
