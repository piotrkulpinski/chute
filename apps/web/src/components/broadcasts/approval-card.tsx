import { ORPCError } from "@orpc/client"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@underpin/ui/button"
import { Callout, CalloutText } from "@underpin/ui/callout"
import { ConfirmDialog } from "@underpin/ui/confirm-dialog"
import { DisabledReason } from "@underpin/ui/disabled-reason"
import { FactsCard } from "@underpin/ui/facts-card"
import { formatDateTime, formatNumber, toError } from "@underpin/utils"
import { type ReactNode, useState } from "react"
import { toast } from "sonner"
import { BroadcastStatusBadge } from "~/components/broadcasts/broadcast-status-badge"
import { orpc } from "~/lib/api"
import {
  type Broadcast,
  broadcastQuery,
  formatSendTime,
  invalidateBroadcasts,
} from "~/lib/broadcasts"
import { toastError, toastFailure } from "~/lib/toast"

interface ApprovalCardProps {
  workspace: string
  broadcast: Broadcast
}

/**
 * The most the broadcast reaches: the topic's subscribers, under the warm-up cap. The segment,
 * the suppression lists and the address checks narrow it further when it sends.
 */
function formatReach({ topicSubscribers, warmupCap }: Broadcast) {
  if (topicSubscribers === null) return
  if (warmupCap === null || warmupCap >= topicSubscribers) return formatNumber(topicSubscribers)

  return `${formatNumber(warmupCap)} of ${formatNumber(topicSubscribers)}`
}

/** Who the approval dialog says the broadcast goes to. */
function formatAudience(broadcast: Broadcast) {
  const reach = formatReach(broadcast)
  const audience = reach ? `at most ${reach} of the topic's subscribers` : "the topic's subscribers"

  return broadcast.segmentId ? `${audience}, narrowed by a segment` : audience
}

/**
 * What a person checks before a broadcast goes out (its topic, reach, warm-up cap, segment and
 * time), what still stops it, and the Approve button for one that waits for approval. Approving
 * names the version shown, so a change made since refuses it.
 */
export function ApprovalCard({ workspace, broadcast }: ApprovalCardProps) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  // The time the card mounted. A page left open past the send time gets a 409 from the server.
  const [openedAt] = useState(() => Date.now())
  const approve = useMutation(
    orpc.broadcasts.approve.mutationOptions({
      onSuccess: async () => {
        await invalidateBroadcasts(queryClient)
        toast.success("Broadcast approved")
      },
    }),
  )

  /**
   * A 409 means the broadcast moved on since the page loaded. The page loads the stored
   * version, and when its content changed, the person is asked to check it before approving.
   */
  async function handleApproveError(error: unknown) {
    if (!(error instanceof ORPCError) || error.code !== "CONFLICT") {
      toastError(toError(error))
      return
    }

    setConfirming(false)
    await invalidateBroadcasts(queryClient)
    const current = await queryClient.fetchQuery(broadcastQuery(workspace, broadcast.id))
    const isChanged = current.updatedAt.getTime() !== broadcast.updatedAt.getTime()

    toastFailure(
      isChanged
        ? "This broadcast changed since you opened it. Check the new version, then approve it."
        : error.message,
    )
  }

  const isWaiting = broadcast.status === "awaiting_approval"
  const isBlocked = broadcast.sendIssues.length > 0
  const isLate =
    broadcast.scheduledAt !== null && new Date(broadcast.scheduledAt).getTime() <= openedAt
  const approveReason =
    broadcast.sendIssues[0] ??
    (isLate
      ? "Its send time passed. Edit it to move it back to drafts, then schedule a new time."
      : undefined)

  const facts: [string, ReactNode][] = [
    ["Status", <BroadcastStatusBadge key="status" status={broadcast.status} />],
    ["Topic", broadcast.topic?.name],
    ["Reaches at most", formatReach(broadcast)],
    ["Warm-up cap", broadcast.warmupCap === null ? "None" : formatNumber(broadcast.warmupCap)],
    // The API returns a segment's id but not its name, so a set segment reads as "A segment".
    ["Segment", broadcast.segmentId ? "A segment" : "Every subscriber of the topic"],
    ["Sends", formatSendTime(broadcast)],
    ["Approved", broadcast.approvedAt && formatDateTime(broadcast.approvedAt)],
  ]

  return (
    <div className="flex flex-col gap-4">
      {isBlocked && (
        <Callout tone="warning">
          <CalloutText>{broadcast.sendIssues.join(" ")}</CalloutText>
        </Callout>
      )}

      <FactsCard
        title={isWaiting ? "Waiting for your approval" : "Send details"}
        description={
          isWaiting
            ? "Check the preview, the reach and the warm-up cap. Approving sends it to the list."
            : undefined
        }
        facts={facts}
        actions={
          isWaiting && (
            <>
              <DisabledReason reason={approveReason}>
                <Button onClick={() => setConfirming(true)}>Approve…</Button>
              </DisabledReason>
              <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title="Approve this broadcast?"
                description={`"${broadcast.subject}" goes to ${formatAudience(broadcast)}, ${broadcast.scheduledAt ? `on ${formatDateTime(broadcast.scheduledAt)}` : "right away"}.`}
                action="Approve broadcast"
                isPending={approve.isPending}
                onConfirm={() =>
                  approve.mutateAsync({
                    workspace,
                    id: broadcast.id,
                    updatedAt: broadcast.updatedAt,
                  })
                }
                onError={error => void handleApproveError(error)}
              />
            </>
          )
        }
      />
    </div>
  )
}
