import type { Stream } from "@chute/database/generated/client/enums"
import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"

interface AlertChannels {
  ALERTS_SLACK_ENABLED?: boolean
  ALERTS_SLACK_WEBHOOK_URL?: string
  ALERTS_TELEGRAM_ENABLED?: boolean
  ALERTS_TELEGRAM_BOT_TOKEN?: string
  ALERTS_TELEGRAM_CHAT_ID?: string
}

/** The prefix of a stream's variables, such as `MARKETING` in `MARKETING_SES_REGION`. */
type StreamPrefix = Uppercase<Stream>

/** The variables that name a stream's key pairs, its region and its event queue. */
type StreamVariables = Partial<
  Record<
    | `${StreamPrefix}_AWS_ACCESS_KEY_ID`
    | `${StreamPrefix}_AWS_SECRET_ACCESS_KEY`
    | `${StreamPrefix}_SEND_AWS_ACCESS_KEY_ID`
    | `${StreamPrefix}_SEND_AWS_SECRET_ACCESS_KEY`
    | `${StreamPrefix}_SES_REGION`
    | `${StreamPrefix}_SQS_QUEUE_URL`,
    string
  >
>

/** A variable the env refuses, and why. */
interface EnvIssue {
  name: string
  message: string
}

interface SesStage {
  NODE_ENV?: string
  TRANSACTIONAL_SES_REGION?: string
}

/** A comma-separated list of addresses or host names, lowercased, with empty entries dropped. */
const LOWERCASE_LIST = z.string().transform(value =>
  value
    .split(",")
    .map(entry => entry.trim().toLowerCase())
    .filter(Boolean),
)

// A local machine and the test suite: the stages that may run without a sign-up list or SES.
const LOCAL_STAGES = new Set(["development", "test"])

/**
 * Whether the stage is local. Any other stage, a misspelt one included, counts as deployed, so a
 * typo closes sign-up and requires SES rather than opening them.
 */
export function isLocalStage(nodeEnv: string | undefined) {
  return nodeEnv !== undefined && LOCAL_STAGES.has(nodeEnv)
}

/**
 * Whether a deployed stage lacks its SES region. Without one the fake transport takes every send,
 * so production would mark mail `sent` and deliver none.
 */
export function isSesRegionMissing({ NODE_ENV, TRANSACTIONAL_SES_REGION }: SesStage) {
  return TRANSACTIONAL_SES_REGION === undefined && !isLocalStage(NODE_ENV)
}

function getPrefix(stream: Stream) {
  return stream.toUpperCase() as StreamPrefix
}

/** Both halves of a key pair, or nothing when either is unset. */
function findKeyPair(accessKeyId: string | undefined, secretAccessKey: string | undefined) {
  if (accessKeyId === undefined || secretAccessKey === undefined) return
  return { accessKeyId, secretAccessKey }
}

/**
 * The key pair that reads a stream's account: its SES event queue and `GetAccount`. Nothing when
 * it is unset, and the AWS SDK then resolves credentials from its usual chain.
 */
export function findReaderKeyPair(values: StreamVariables, stream: Stream) {
  const prefix = getPrefix(stream)
  return findKeyPair(
    values[`${prefix}_AWS_ACCESS_KEY_ID`],
    values[`${prefix}_AWS_SECRET_ACCESS_KEY`],
  )
}

/**
 * The key pair that sends through a stream's account. A send-only pair wins when it is set, and
 * the reader pair covers sending without one, so either can be deployed first.
 */
export function findSenderKeyPair(values: StreamVariables, stream: Stream) {
  const prefix = getPrefix(stream)
  return (
    findKeyPair(
      values[`${prefix}_SEND_AWS_ACCESS_KEY_ID`],
      values[`${prefix}_SEND_AWS_SECRET_ACCESS_KEY`],
    ) ?? findReaderKeyPair(values, stream)
  )
}

/**
 * The half of a key pair that is missing, by variable name. With one half set, the pair would
 * quietly count as unset, so the env refuses to load instead.
 */
function findMissingHalf(values: StreamVariables, pair: `${StreamPrefix}_${"AWS" | "SEND_AWS"}`) {
  const accessKeyId = values[`${pair}_ACCESS_KEY_ID`]
  const secretAccessKey = values[`${pair}_SECRET_ACCESS_KEY`]

  if (accessKeyId !== undefined && secretAccessKey === undefined) {
    return `${pair}_SECRET_ACCESS_KEY`
  }
  if (accessKeyId === undefined && secretAccessKey !== undefined) {
    return `${pair}_ACCESS_KEY_ID`
  }
  return
}

/**
 * The half of a stream's send-only key pair that is missing, by variable name. With one half set,
 * sends would quietly fall back to the reader pair, so the env refuses to load instead.
 */
export function findMissingSendKey(values: StreamVariables, stream: Stream) {
  return findMissingHalf(values, `${getPrefix(stream)}_SEND_AWS`)
}

/**
 * The half of a stream's reader key pair that is missing, by variable name. With one half set,
 * reads would quietly fall back to the AWS SDK's usual chain, so the env refuses to load instead.
 */
export function findMissingReaderKey(values: StreamVariables, stream: Stream) {
  return findMissingHalf(values, `${getPrefix(stream)}_AWS`)
}

/**
 * What the marketing stream's settings lack or share with the transactional stream. The stream
 * is on once `MARKETING_SES_REGION` is set, and it then needs its own reader key pair: the AWS
 * SDK's usual chain could resolve to the transactional account, and marketing mail must never
 * reach it. A deployed stage also needs the event queue, or no bounce or complaint of a marketing
 * send would ever suppress an address. The queue needs the region, and no queue or key may be the
 * transactional stream's.
 */
export function getMarketingIssues(values: StreamVariables & SesStage): EnvIssue[] {
  const issues: EnvIssue[] = []
  const isOn = values.MARKETING_SES_REGION !== undefined

  // A half pair is refused on its own, by the check every stream's pairs get.
  const hasHalfPair = findMissingReaderKey(values, "marketing") !== undefined
  if (isOn && !hasHalfPair && findReaderKeyPair(values, "marketing") === undefined) {
    issues.push({
      name: "MARKETING_AWS_ACCESS_KEY_ID",
      message:
        "Set MARKETING_AWS_ACCESS_KEY_ID and MARKETING_AWS_SECRET_ACCESS_KEY: the marketing stream never sends with the default AWS credentials.",
    })
  }

  if (isOn && values.MARKETING_SQS_QUEUE_URL === undefined && !isLocalStage(values.NODE_ENV)) {
    issues.push({
      name: "MARKETING_SQS_QUEUE_URL",
      message:
        "Set MARKETING_SQS_QUEUE_URL: without it no bounce or complaint of a marketing send is recorded.",
    })
  }

  if (!isOn && values.MARKETING_SQS_QUEUE_URL !== undefined) {
    issues.push({
      name: "MARKETING_SES_REGION",
      message:
        "Set MARKETING_SES_REGION, or unset MARKETING_SQS_QUEUE_URL: the queue needs the stream on.",
    })
  }

  if (
    values.MARKETING_SQS_QUEUE_URL !== undefined &&
    values.MARKETING_SQS_QUEUE_URL === values.TRANSACTIONAL_SQS_QUEUE_URL
  ) {
    issues.push({
      name: "MARKETING_SQS_QUEUE_URL",
      message: "Give the marketing stream its own queue: two streams cannot share one.",
    })
  }

  const transactionalKeys = new Set(
    [values.TRANSACTIONAL_AWS_ACCESS_KEY_ID, values.TRANSACTIONAL_SEND_AWS_ACCESS_KEY_ID].filter(
      key => key !== undefined,
    ),
  )
  for (const name of ["MARKETING_AWS_ACCESS_KEY_ID", "MARKETING_SEND_AWS_ACCESS_KEY_ID"] as const) {
    const key = values[name]
    if (key !== undefined && transactionalKeys.has(key)) {
      issues.push({
        name,
        message: `Give ${name} a key of the marketing account: it holds a transactional key.`,
      })
    }
  }

  return issues
}

/**
 * The settings an enabled alert channel lacks, by variable name. A flag that is on without its
 * webhook or token would drop every alert in silence, so the env refuses to load instead.
 */
export function getMissingAlertSettings(values: AlertChannels) {
  const missing: string[] = []

  if (values.ALERTS_SLACK_ENABLED && values.ALERTS_SLACK_WEBHOOK_URL === undefined) {
    missing.push("ALERTS_SLACK_WEBHOOK_URL")
  }
  if (values.ALERTS_TELEGRAM_ENABLED) {
    if (values.ALERTS_TELEGRAM_BOT_TOKEN === undefined) missing.push("ALERTS_TELEGRAM_BOT_TOKEN")
    if (values.ALERTS_TELEGRAM_CHAT_ID === undefined) missing.push("ALERTS_TELEGRAM_CHAT_ID")
  }

  return missing
}

export const env = createEnv({
  server: {
    // The plain checkout's port. `devport run` sets a worktree's own.
    API_PORT: z.coerce.number().int().positive().default(6971),
    // The web app's origin, which proxies `/api` and `/rpc` here, so the session cookie is
    // first-party for the browser. `devport run` sets a worktree's own.
    BETTER_AUTH_URL: z.url().default("http://localhost:6973"),
    // Signs session cookies. Locally a generated value in `.env`, never a shared one.
    BETTER_AUTH_SECRET: z.string().min(32),
    // Who may create an account. Unset, anyone may in development and the tests, nobody elsewhere.
    AUTH_ALLOWED_EMAILS: LOWERCASE_LIST.optional(),
    // Other hosts the private app answers on, such as the container's name for a caller on the
    // same Docker network. The host of `BETTER_AUTH_URL` and loopback always do. Any other host
    // that is no workspace's public or marketing domain answers 404, except `/healthz`.
    // `/metrics` answers only on loopback and these hosts, never on the host of `BETTER_AUTH_URL`.
    PRIVATE_HOSTS: LOWERCASE_LIST.optional(),
    // pg-boss opens its own pool on the database Prisma uses.
    DATABASE_URL: z.string(),
    // The transactional stream's SES account. Required outside development and the tests.
    // Without a region, sends go to the fake transport, which records them and reaches no AWS
    // account. The key pair reads the event queue and the account, and sends too unless the
    // send-only pair is set. Without a pair, the AWS SDK resolves credentials from its usual chain.
    TRANSACTIONAL_SES_REGION: z.string().optional(),
    TRANSACTIONAL_SES_CONFIGURATION_SET: z.string().optional(),
    TRANSACTIONAL_AWS_ACCESS_KEY_ID: z.string().optional(),
    TRANSACTIONAL_AWS_SECRET_ACCESS_KEY: z.string().optional(),
    // A key pair used only to send, so the reader pair needs no SES send permission. Both halves
    // or neither, and a blank value is refused rather than sent to SES as an empty key.
    TRANSACTIONAL_SEND_AWS_ACCESS_KEY_ID: z.string().min(1).optional(),
    TRANSACTIONAL_SEND_AWS_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    // The SQS queue the transactional account's SES events reach through SNS, read with the reader
    // key pair above. Unset, the event consumer stays off and nothing polls AWS.
    TRANSACTIONAL_SQS_QUEUE_URL: z.url().optional(),
    // The marketing stream's SES account, a separate AWS account from the transactional one. The
    // stream is on once the region is set, and then needs the reader key pair. Without a region,
    // a deployed stage turns the stream off: nothing polls its queue and a marketing send fails
    // with the reason. Development and the tests send marketing mail to the fake transport
    // instead. The pairs work like the transactional ones, and no key or queue may be the
    // transactional stream's.
    MARKETING_SES_REGION: z.string().min(1).optional(),
    MARKETING_SES_CONFIGURATION_SET: z.string().min(1).optional(),
    MARKETING_AWS_ACCESS_KEY_ID: z.string().min(1).optional(),
    MARKETING_AWS_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    MARKETING_SEND_AWS_ACCESS_KEY_ID: z.string().min(1).optional(),
    MARKETING_SEND_AWS_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    MARKETING_SQS_QUEUE_URL: z.url().optional(),
    // Where deliverability alerts go. Each channel is off until its flag is `true`, and an
    // enabled one needs its settings. The Slack webhook is an incoming webhook URL.
    ALERTS_SLACK_ENABLED: z.stringbool().default(false),
    ALERTS_SLACK_WEBHOOK_URL: z.url().optional(),
    ALERTS_TELEGRAM_ENABLED: z.stringbool().default(false),
    ALERTS_TELEGRAM_BOT_TOKEN: z.string().min(1).optional(),
    ALERTS_TELEGRAM_CHAT_ID: z.string().min(1).optional(),
    // How a send learns whether a recipient's domain has a mail server: `dns` asks DNS, `fake`
    // answers that every domain has one except those under `.invalid`, so a test reaches no DNS.
    MAIL_HOST_LOOKUP: z.enum(["dns", "fake"]).default("dns"),
    // The public list of disposable email domains the daily refresh copies, one domain a line.
    DISPOSABLE_DOMAINS_URL: z
      .url()
      .default(
        "https://raw.githubusercontent.com/disposable/disposable-email-domains/master/domains.txt",
      ),
    // Left unconstrained: a deploy that names its own stage must not fail validation here.
    NODE_ENV: z.string().optional(),
  },

  createFinalSchema: shape =>
    z
      .object(shape)
      .refine(values => !isSesRegionMissing(values), {
        message:
          "Set TRANSACTIONAL_SES_REGION: outside development and the tests, mail goes to SES.",
        path: ["TRANSACTIONAL_SES_REGION"],
      })
      .superRefine((values, context) => {
        for (const stream of ["transactional", "marketing"] as const) {
          for (const missingKey of [
            findMissingReaderKey(values, stream),
            findMissingSendKey(values, stream),
          ]) {
            if (missingKey === undefined) continue
            context.addIssue({
              code: "custom",
              message: `Set ${missingKey}, or unset its pair: the two halves of a key go together.`,
              path: [missingKey],
            })
          }
        }

        for (const { name, message } of getMarketingIssues(values)) {
          context.addIssue({ code: "custom", message, path: [name] })
        }

        for (const name of getMissingAlertSettings(values)) {
          context.addIssue({
            code: "custom",
            message: `Set ${name}, or turn its alert channel off.`,
            path: [name],
          })
        }
      }),

  runtimeEnv: process.env,
})
