import {
  CloudWatchClient,
  GetMetricStatisticsCommand,
  type GetMetricStatisticsOutput,
} from "@aws-sdk/client-cloudwatch"
import { GetAccountCommand, type GetAccountResponse, SESv2Client } from "@aws-sdk/client-sesv2"
import type { SesAccountSnapshotInput } from "@chute/database/deliverability"
import { type Stream, STREAMS } from "@chute/database/enums"
import { DAY_MS, isKeyInObject } from "@underpin/utils"
import { env, findReaderKeyPair } from "../env"

type SesAccountRates = Pick<
  SesAccountSnapshotInput,
  "bounceRate" | "complaintRate" | "ratesMeasuredAt"
>

type SesAccountStatus = Omit<SesAccountSnapshotInput, "stream" | "region" | keyof SesAccountRates>

/**
 * One stream's SES account. The reputation job reaches SES only through this, so the tests
 * drive it with a fake and never reach AWS.
 */
export interface SesAccount {
  stream: Stream
  region: string
  getStatus(): Promise<SesAccountStatus>
  getRates(): Promise<SesAccountRates>
}

/** The calls of the SES v2 client the account reads, so a test can fake the client alone. */
export interface SesV2Sender {
  send(command: GetAccountCommand): Promise<GetAccountResponse>
}

/** The call of the CloudWatch client the account reads its rates with. */
export interface CloudWatchSender {
  send(command: GetMetricStatisticsCommand): Promise<GetMetricStatisticsOutput>
}

// SES may publish no rate for a while on a quiet account, such as one that sends a weekly
// newsletter, so the latest one is looked up over two weeks.
const RATES_LOOKBACK_MS = 14 * DAY_MS

const RATES_PERIOD_SECONDS = 3600

// SES's enforcement statuses, as `GetAccount` spells them.
const ENFORCEMENT_STATUSES = {
  HEALTHY: "healthy",
  PROBATION: "probation",
  SHUTDOWN: "shutdown",
} as const

/** Reads the stored form of SES's enforcement status. A status SES adds later is `unknown`. */
export function parseEnforcementStatus(value: string | undefined) {
  if (value !== undefined && isKeyInObject(value, ENFORCEMENT_STATUSES)) {
    return ENFORCEMENT_STATUSES[value]
  }

  return "unknown" as const
}

/** The status `GetAccount` answered, with a missing figure read as zero or off. */
export function parseAccountResponse(response: GetAccountResponse): SesAccountStatus {
  return {
    sendingEnabled: response.SendingEnabled ?? false,
    productionAccessEnabled: response.ProductionAccessEnabled ?? false,
    enforcementStatus: parseEnforcementStatus(response.EnforcementStatus),
    max24HourSend: response.SendQuota?.Max24HourSend ?? 0,
    maxSendRate: response.SendQuota?.MaxSendRate ?? 0,
    sentLast24Hours: response.SendQuota?.SentLast24Hours ?? 0,
  }
}

/** The latest hourly value of one of the account's reputation metrics, as a fraction. */
async function findLatestRate(cloudWatch: CloudWatchSender, metricName: string) {
  const now = Date.now()
  const response = await cloudWatch.send(
    new GetMetricStatisticsCommand({
      Namespace: "AWS/SES",
      MetricName: metricName,
      Statistics: ["Maximum"],
      Period: RATES_PERIOD_SECONDS,
      StartTime: new Date(now - RATES_LOOKBACK_MS),
      EndTime: new Date(now),
    }),
  )

  // CloudWatch answers the hours in no particular order.
  return (response.Datapoints ?? [])
    .flatMap(({ Maximum: rate, Timestamp: measuredAt }) =>
      rate === undefined || measuredAt === undefined ? [] : [{ rate, measuredAt }],
    )
    .toSorted((first, second) => second.measuredAt.getTime() - first.measuredAt.getTime())
    .at(0)
}

async function readRates(cloudWatch: CloudWatchSender): Promise<SesAccountRates> {
  const [bounce, complaint] = await Promise.all([
    findLatestRate(cloudWatch, "Reputation.BounceRate"),
    findLatestRate(cloudWatch, "Reputation.ComplaintRate"),
  ])
  const measured = [bounce, complaint].flatMap(latest => (latest ? [latest.measuredAt] : []))

  return {
    bounceRate: bounce?.rate ?? null,
    complaintRate: complaint?.rate ?? null,
    ratesMeasuredAt:
      measured.toSorted((first, second) => first.getTime() - second.getTime()).at(0) ?? null,
  }
}

interface SesAccountOptions {
  stream: Stream
  region: string
  client: SesV2Sender
  cloudWatch: CloudWatchSender
}

export function createSesAccount({
  stream,
  region,
  client,
  cloudWatch,
}: SesAccountOptions): SesAccount {
  return {
    stream,
    region,
    getStatus: async () => parseAccountResponse(await client.send(new GetAccountCommand({}))),
    getRates: () => readRates(cloudWatch),
  }
}

/**
 * The SES accounts the env configures, one per stream with a region, each read with its own
 * stream's reader key pair. Empty without one, which makes the reputation job a no-op, so local
 * dev and the tests never reach AWS. The env requires the marketing reader pair once the
 * marketing stream is on. Without the transactional reader pair, the AWS SDK resolves
 * credentials from its usual chain.
 */
export function getSesAccounts(): SesAccount[] {
  const regions = {
    transactional: env.TRANSACTIONAL_SES_REGION,
    marketing: env.MARKETING_SES_REGION,
  } satisfies Record<Stream, string | undefined>

  return STREAMS.flatMap(stream => {
    const region = regions[stream]
    if (region === undefined) return []

    const options = { region, credentials: findReaderKeyPair(env, stream) }
    return [
      createSesAccount({
        stream,
        region,
        client: new SESv2Client(options),
        cloudWatch: new CloudWatchClient(options),
      }),
    ]
  })
}
