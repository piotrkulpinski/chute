import { findBroadcast } from "@chute/database/broadcasts"
import { findWorkspace } from "@chute/database/workspaces"
import { fromPrisma } from "pg-boss"
import { z } from "zod"
import { env } from "../env"
import { type AlertSender, getAlertSenders, sendAlert } from "../lib/alerts"
import { defineJob, enqueue } from "../lib/jobs"

/** A transaction pg-boss can write the notice in, beside the status move. */
type QueueTransaction = Parameters<typeof fromPrisma>[0]

/**
 * Tells the alert channels that a broadcast waits for approval, with a link to its approval
 * screen in the web app. A broadcast that left `awaiting_approval` before the job ran gets no
 * notice.
 */

type NotifyApprovalInput = z.infer<typeof NOTIFY_APPROVAL_INPUT>

const NOTIFY_APPROVAL_INPUT = z.object({ workspaceId: z.string(), broadcastId: z.string() })

const SENDERS = getAlertSenders()

/** The web app's page of the broadcast, where a person approves it. */
export function getBroadcastUrl(workspaceSlug: string, broadcastId: string) {
  return new URL(`/${workspaceSlug}/broadcasts/${broadcastId}`, env.BETTER_AUTH_URL).href
}

/** Posts the notice. Throws when every channel refused it, so the job retries. */
export async function notifyBroadcastApproval(
  { workspaceId, broadcastId }: NotifyApprovalInput,
  senders: AlertSender[] = SENDERS,
) {
  const [workspace, broadcast] = await Promise.all([
    findWorkspace(workspaceId),
    findBroadcast({ workspaceId, id: broadcastId }),
  ])
  if (!workspace || broadcast?.status !== "awaiting_approval") return

  const text = [
    `${workspace.name}: the broadcast "${broadcast.subject}" waits for approval.`,
    getBroadcastUrl(workspace.slug, broadcast.id),
  ].join("\n")

  if (!(await sendAlert(senders, text))) {
    throw new Error(`No alert channel took the approval notice of ${broadcast.id}`)
  }
}

// Three retries five minutes apart outlast a short outage of a channel.
const notifyApprovalJob = defineJob({
  name: "broadcasts.notify-approval",
  input: NOTIFY_APPROVAL_INPUT,
  retry: { retryLimit: 3, retryDelay: 300, retryBackoff: false, expireInSeconds: 120 },
  handler: input => notifyBroadcastApproval(input),
})

/** Queues the notice for a broadcast that just moved to `awaiting_approval`. */
export async function enqueueBroadcastApprovalNotice(
  transaction: QueueTransaction,
  input: NotifyApprovalInput,
) {
  return await enqueue(notifyApprovalJob, input, { db: fromPrisma(transaction) })
}
