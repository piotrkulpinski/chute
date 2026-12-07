import { isBroadcastCancellable } from "@chute/core/broadcasts"
import { ORPCError } from "@orpc/client"
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link, notFound } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Callout, CalloutText } from "@underpin/ui/callout"
import { ConfirmDialog } from "@underpin/ui/confirm-dialog"
import { BackLink } from "@underpin/ui/section-header"
import { useState } from "react"
import { toast } from "sonner"
import { ApprovalCard } from "~/components/broadcasts/approval-card"
import { BroadcastEditor } from "~/components/broadcasts/broadcast-editor"
import { BroadcastPreview } from "~/components/broadcasts/broadcast-preview"
import { ResultsCard } from "~/components/broadcasts/results-card"
import { ScheduleButton } from "~/components/broadcasts/schedule-dialog"
import { TestSendButton } from "~/components/broadcasts/test-send-dialog"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { orpc } from "~/lib/api"
import { BROADCAST_STATUS_COPY, broadcastQuery, invalidateBroadcasts } from "~/lib/broadcasts"
import { useDocumentTitle } from "~/lib/title"
import { toastError } from "~/lib/toast"
import { topicsQuery } from "~/lib/topics"
import { workspaceQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/broadcasts/$broadcastId")({
  loader: async ({ params, context }) => {
    const workspace = await context.queryClient.ensureQueryData(workspaceQuery(params.workspace))

    try {
      await Promise.all([
        context.queryClient.ensureQueryData(broadcastQuery(workspace.id, params.broadcastId)),
        context.queryClient.ensureQueryData(topicsQuery(workspace.id)),
      ])
    } catch (error) {
      if (error instanceof ORPCError && error.code === "NOT_FOUND") throw notFound()
      throw error
    }
  },
  component: BroadcastPage,
})

function BroadcastPage() {
  const { workspace: slug, broadcastId } = Route.useParams()
  const queryClient = useQueryClient()
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  const { data: broadcast } = useSuspenseQuery(broadcastQuery(workspace.id, broadcastId))
  useDocumentTitle(`${broadcast.subject} · ${workspace.name}`)

  const cancel = useMutation(
    orpc.broadcasts.cancel.mutationOptions({
      onSuccess: async () => {
        await invalidateBroadcasts(queryClient)
        toast.success("Broadcast cancelled")
      },
    }),
  )

  const pause = useMutation(
    orpc.broadcasts.pause.mutationOptions({
      onSuccess: async () => {
        await invalidateBroadcasts(queryClient)
        toast.success("Broadcast paused")
      },
    }),
  )

  const resume = useMutation(
    orpc.broadcasts.resume.mutationOptions({
      onSuccess: async () => {
        await invalidateBroadcasts(queryClient)
        toast.success("Broadcast resumed")
      },
    }),
  )

  const [isDirty, setIsDirty] = useState(false)
  const [isEditingRequest, setIsEditingRequest] = useState(false)
  const [seenStatus, setSeenStatus] = useState(broadcast.status)
  // A new status ends an edit started on the old one: a broadcast scheduled again opens read-only.
  if (seenStatus !== broadcast.status) {
    setSeenStatus(broadcast.status)
    setIsEditingRequest(false)
  }

  const isDraft = broadcast.status === "draft"
  const isWaiting = broadcast.status === "awaiting_approval"
  // A broadcast awaiting approval shows the stored version beside Approve, so the approver sees
  // what they approve. Editing it is a deliberate step, and saving moves it back to drafts.
  const isEditing = isDraft || (isWaiting && isEditingRequest)
  const isSending = broadcast.status === "sending"
  const isPaused = broadcast.status === "paused"

  return (
    <WorkspacePage
      back={
        <BackLink render={<Link to="/$workspace/broadcasts" params={{ workspace: slug }} />}>
          Broadcasts
        </BackLink>
      }
      title={broadcast.subject}
      description={`${BROADCAST_STATUS_COPY[broadcast.status].label}${broadcast.topic ? ` to ${broadcast.topic.name}` : ""}`}
      actions={
        <>
          {isBroadcastCancellable(broadcast.status) && (
            <ConfirmDialog
              trigger={<Button variant="secondary">Cancel broadcast…</Button>}
              title="Cancel this broadcast?"
              description="It never sends, and it cannot be scheduled again. Draft a new one to send this content later."
              action="Cancel broadcast"
              tone="danger"
              isPending={cancel.isPending}
              onConfirm={() => cancel.mutateAsync({ workspace: workspace.id, id: broadcast.id })}
              onError={error => toastError(error as Error)}
            />
          )}
          {isSending && (
            <ConfirmDialog
              trigger={<Button variant="secondary">Pause…</Button>}
              title="Pause this broadcast?"
              description="Its queued copies wait until you resume it. Copies already sent stay sent."
              action="Pause broadcast"
              isPending={pause.isPending}
              onConfirm={() => pause.mutateAsync({ workspace: workspace.id, id: broadcast.id })}
              onError={error => toastError(error as Error)}
            />
          )}
          {isPaused && (
            <ConfirmDialog
              trigger={<Button>Resume…</Button>}
              title="Resume this broadcast?"
              description="Its queued copies go out from where it stopped, and nobody gets one twice. If its bounce or complaint rate is past the safety stop, the stop then counts only the copies sent from now."
              action="Resume broadcast"
              isPending={resume.isPending}
              onConfirm={() => resume.mutateAsync({ workspace: workspace.id, id: broadcast.id })}
              onError={error => toastError(error as Error)}
            />
          )}
          <TestSendButton workspace={workspace.id} broadcastId={broadcast.id} />
          {isWaiting && !isEditingRequest && (
            <Button variant="secondary" onClick={() => setIsEditingRequest(true)}>
              Edit (moves back to drafts)
            </Button>
          )}
          {isWaiting && isEditingRequest && (
            <Button
              variant="secondary"
              onClick={() => {
                setIsEditingRequest(false)
                setIsDirty(false)
              }}
            >
              Discard changes
            </Button>
          )}
          {isDraft && (
            <ScheduleButton
              workspace={workspace.id}
              broadcastId={broadcast.id}
              disabledReason={isDirty ? "Save your changes first." : broadcast.sendIssues[0]}
            />
          )}
        </>
      }
    >
      {isPaused && broadcast.statusReason && (
        <Callout tone="warning">
          <CalloutText>{`Paused. ${broadcast.statusReason}`}</CalloutText>
        </Callout>
      )}

      {broadcast.startedAt !== null && (
        <ResultsCard workspace={workspace.id} broadcastId={broadcast.id} isSending={isSending} />
      )}

      {!isEditing && <ApprovalCard workspace={workspace.id} broadcast={broadcast} />}

      {isEditing ? (
        <BroadcastEditor
          workspace={workspace.id}
          slug={slug}
          broadcast={broadcast}
          onDirtyChange={setIsDirty}
        />
      ) : (
        <BroadcastPreview
          workspace={workspace.id}
          content={{
            subject: broadcast.subject,
            preheader: broadcast.preheader ?? "",
            body: broadcast.body,
          }}
        />
      )}
    </WorkspacePage>
  )
}
