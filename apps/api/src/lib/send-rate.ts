import { listLatestSesAccountSnapshots } from "@chute/database/deliverability"
import { SECOND_MS } from "@underpin/utils"

/**
 * The pace of the marketing stream. Every broadcast sends through one SES account, so the
 * senders share one limiter: two broadcasts at once split the account's rate rather than each
 * taking all of it. The API runs as one process, so a limiter in memory covers every sender.
 */

export interface RateLimiter {
  /** Resolves when the next send may start, at most `perSecond` sends a second. */
  wait(perSecond: number): Promise<void>
}

/**
 * The rate a new SES account starts with in the sandbox. A stream never read from SES sends at
 * this pace, which no account refuses.
 */
const DEFAULT_SEND_RATE = 1

/** A limiter that spaces sends evenly. `sleep` is the wait, which a test replaces. */
export function createRateLimiter(
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
): RateLimiter {
  let nextAt = 0

  return {
    async wait(perSecond) {
      const now = Date.now()
      const at = Math.max(now, nextAt)
      nextAt = at + SECOND_MS / perSecond
      if (at > now) await sleep(at - now)
    },
  }
}

/** The limiter every broadcast sender in this process shares. */
export const MARKETING_RATE_LIMITER = createRateLimiter()

/** What the marketing account's latest snapshot says about its sending. */
export interface MarketingAccountState {
  /** Sends a second the account allows, or `DEFAULT_SEND_RATE` when never read. */
  sendRate: number
  /** False when SES paused the account's sending. True when never read. */
  isSendingEnabled: boolean
}

/** The marketing account's rate and sending status from its latest snapshot. */
export async function getMarketingAccountState(): Promise<MarketingAccountState> {
  const snapshots = await listLatestSesAccountSnapshots()
  const marketing = snapshots.find(snapshot => snapshot.stream === "marketing")
  if (!marketing) return { sendRate: DEFAULT_SEND_RATE, isSendingEnabled: true }

  return {
    sendRate: marketing.maxSendRate > 0 ? marketing.maxSendRate : DEFAULT_SEND_RATE,
    isSendingEnabled: marketing.sendingEnabled,
  }
}
