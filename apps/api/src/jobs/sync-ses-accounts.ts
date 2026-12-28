import { SES_ACCOUNT_SYNC_MINUTES } from "@chute/core/deliverability"
import { recordSesAccountSnapshot } from "@chute/database/deliverability"
import { redactQueryError } from "@chute/database/errors"
import { SECOND_MS, withTimeout } from "@underpin/utils"
import { z } from "zod"
import { defineJob } from "../lib/jobs"
import { getSesAccounts, type SesAccount } from "../lib/ses-account"

/**
 * Reads each stream's SES account every `SES_ACCOUNT_SYNC_MINUTES` minutes and stores a snapshot for
 * the overview: the sending status, enforcement status and quota through the SES v2 API, and the
 * bounce and complaint rates AWS judges the account by from CloudWatch. Without an SES region no
 * account is configured and the job does nothing, so local dev and the tests never reach AWS.
 */

const SES_ACCOUNTS = getSesAccounts()

// The AWS SDK sets no request timeout, and a call that hangs would hold back every account's status.
const RATES_TIMEOUT_MS = 10 * SECOND_MS

const NO_RATES = { bounceRate: null, complaintRate: null, ratesMeasuredAt: null }

/**
 * Stores a snapshot of every account. One account that fails is logged and the others are still
 * read. When only the rates fail or time out, the snapshot is stored without them: a broadcast
 * reads it to see that SES paused the account. The job throws after the loop when any read failed,
 * so pg-boss retries it.
 */
export async function syncSesAccounts(
  accounts: SesAccount[] = SES_ACCOUNTS,
  ratesTimeoutMs = RATES_TIMEOUT_MS,
) {
  const failures: string[] = []

  for (const account of accounts) {
    try {
      const [status, rates] = await Promise.all([
        account.getStatus(),
        withTimeout(account.getRates(), ratesTimeoutMs).catch((error: unknown) => {
          console.error(`Reading the ${account.stream} SES account's rates failed`, error)
          failures.push(`${account.stream} rates`)
          return NO_RATES
        }),
      ])
      await recordSesAccountSnapshot({
        stream: account.stream,
        region: account.region,
        ...status,
        ...rates,
      })
    } catch (error) {
      console.error(`Reading the ${account.stream} SES account failed`, redactQueryError(error))
      failures.push(account.stream)
    }
  }

  if (failures.length > 0) {
    throw new Error(`Reading the SES account failed for: ${failures.join(", ")}`)
  }
}

// Two retries a minute apart: the next scheduled read follows soon after in any case.
defineJob({
  name: "ses.sync-accounts",
  input: z.object({}),
  retry: { retryLimit: 2, retryDelay: 60, retryBackoff: false, expireInSeconds: 120 },
  schedule: `*/${SES_ACCOUNT_SYNC_MINUTES} * * * *`,
  handler: () => syncSesAccounts(),
})
