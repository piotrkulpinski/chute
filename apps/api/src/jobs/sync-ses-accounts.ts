import { SES_ACCOUNT_SYNC_MINUTES } from "@chute/core/deliverability"
import { recordSesAccountSnapshot } from "@chute/database/deliverability"
import { redactQueryError } from "@chute/database/errors"
import { z } from "zod"
import { defineJob } from "../lib/jobs"
import { getSesAccounts, type SesAccount } from "../lib/ses-account"

/**
 * Reads each stream's SES account (sending status, enforcement status and quota) through the SES
 * v2 API every `SES_ACCOUNT_SYNC_MINUTES` minutes, and stores a snapshot for the overview. Without
 * an SES region no account is configured and the job does nothing, so local dev and the tests
 * never reach AWS.
 */

const SES_ACCOUNTS = getSesAccounts()

/**
 * Stores a snapshot of every account. One account that fails is logged and the others are still
 * read. The job throws after the loop when any failed, so pg-boss retries it.
 */
export async function syncSesAccounts(accounts: SesAccount[] = SES_ACCOUNTS) {
  const failures: string[] = []

  for (const account of accounts) {
    try {
      const status = await account.getStatus()
      await recordSesAccountSnapshot({ stream: account.stream, region: account.region, ...status })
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
