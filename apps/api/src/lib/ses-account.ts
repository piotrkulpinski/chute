import { GetAccountCommand, type GetAccountResponse, SESv2Client } from "@aws-sdk/client-sesv2"
import type { SesAccountSnapshotInput } from "@chute/database/deliverability"
import { env, findReaderKeyPair } from "../env"

/** What one stream's SES account answers about itself, before it is stored. */
type SesAccountStatus = Omit<SesAccountSnapshotInput, "stream" | "region">

/**
 * One stream's SES account. The reputation job reaches SES only through this, so the tests
 * drive it with a fake and never reach AWS.
 */
export interface SesAccount {
  stream: SesAccountSnapshotInput["stream"]
  region: string
  getStatus(): Promise<SesAccountStatus>
}

/** The calls of the SES v2 client the account reads, so a test can fake the client alone. */
export interface SesV2Sender {
  send(command: GetAccountCommand): Promise<GetAccountResponse>
}

// SES's enforcement statuses, as `GetAccount` spells them.
const ENFORCEMENT_STATUSES = {
  HEALTHY: "healthy",
  PROBATION: "probation",
  SHUTDOWN: "shutdown",
} as const

/** Reads the stored form of SES's enforcement status. A status SES adds later is `unknown`. */
export function parseEnforcementStatus(value: string | undefined) {
  if (value !== undefined && Object.hasOwn(ENFORCEMENT_STATUSES, value)) {
    return ENFORCEMENT_STATUSES[value as keyof typeof ENFORCEMENT_STATUSES]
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

interface SesAccountOptions {
  stream: SesAccount["stream"]
  region: string
  client: SesV2Sender
}

/** An account read through the SES v2 `GetAccount` call. */
export function createSesAccount({ stream, region, client }: SesAccountOptions): SesAccount {
  return {
    stream,
    region,
    getStatus: async () => parseAccountResponse(await client.send(new GetAccountCommand({}))),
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
  } satisfies Record<SesAccount["stream"], string | undefined>

  return Object.entries(regions).flatMap(([name, region]) => {
    if (region === undefined) return []

    const stream = name as SesAccount["stream"]
    const client = new SESv2Client({ region, credentials: findReaderKeyPair(env, stream) })
    return [createSesAccount({ stream, region, client })]
  })
}
