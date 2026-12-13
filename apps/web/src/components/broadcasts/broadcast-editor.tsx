import { BROADCAST_BODY_RULE } from "@chute/core/broadcasts"
import { useSelector } from "@tanstack/react-form"
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Callout, CalloutText } from "@underpin/ui/callout"
import { Card, CardPanel } from "@underpin/ui/card"
import { Form } from "@underpin/ui/form"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { BroadcastPreview } from "~/components/broadcasts/broadcast-preview"
import { orpc } from "~/lib/api"
import {
  type Broadcast,
  broadcastFormSchema,
  getBroadcastFormValues,
  getBroadcastWrite,
  invalidateBroadcasts,
} from "~/lib/broadcasts"
import { submit, useAppForm } from "~/lib/forms"
import { topicsQuery } from "~/lib/topics"
import { useUnsavedChanges } from "~/lib/unsaved-changes"

interface BroadcastEditorProps {
  /** The workspace's id. */
  workspace: string
  /** The workspace's slug, for the page a new broadcast opens on. */
  slug: string
  /** The broadcast to change. Without one, saving drafts a new broadcast. */
  broadcast?: Broadcast
  /** Reports whether the form holds changes not saved yet. */
  onDirtyChange?: (isDirty: boolean) => void
}

/**
 * The Markdown editor beside a live preview in the workspace's layout. Saving a broadcast that
 * waits for approval moves it back to a draft, and the button says so. A newer stored version
 * replaces the form only while it holds no unsaved changes. Otherwise a notice offers to load it.
 */
export function BroadcastEditor({
  workspace,
  slug,
  broadcast,
  onDirtyChange,
}: BroadcastEditorProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { data: topics } = useSuspenseQuery(topicsQuery(workspace))
  const marketingTopics = Object.fromEntries(
    topics.filter(topic => topic.kind === "marketing").map(topic => [topic.key, topic.name]),
  )

  // The stored version the form started from, by its `updatedAt`.
  const [baseVersion, setBaseVersion] = useState(broadcast?.updatedAt.getTime())

  const create = useMutation(
    orpc.broadcasts.create.mutationOptions({ onSuccess: () => invalidateBroadcasts(queryClient) }),
  )
  const update = useMutation(orpc.broadcasts.update.mutationOptions())

  const form = useAppForm({
    defaultValues: getBroadcastFormValues(broadcast),
    validators: { onDynamic: broadcastFormSchema },
    onSubmit: async ({ value, formApi }) => {
      const write = getBroadcastWrite(value)

      if (!broadcast) {
        const created = await submit(formApi, () => create.mutateAsync({ workspace, ...write }))
        if (!created) return

        formApi.reset(value)
        toast.success("Draft saved")
        await navigate({
          ignoreBlocker: true,
          to: "/$workspace/broadcasts/$broadcastId",
          params: { workspace: slug, broadcastId: created.id },
        })
        return
      }

      const saved = await submit(formApi, () =>
        update.mutateAsync({ workspace, id: broadcast.id, ...write }),
      )
      if (!saved) return

      setBaseVersion(saved.updatedAt.getTime())
      formApi.reset(value)
      void invalidateBroadcasts(queryClient)
      toast.success(
        broadcast.status === "awaiting_approval" ? "Saved and moved back to drafts" : "Draft saved",
      )
    },
  })

  const isDirty = useSelector(form.store, state => state.isDirty)
  useUnsavedChanges(isDirty)
  const storedVersion = broadcast?.updatedAt.getTime()
  const isStale = storedVersion !== baseVersion

  function loadStoredVersion() {
    if (!broadcast) return
    form.reset(getBroadcastFormValues(broadcast))
    setBaseVersion(storedVersion)
  }

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  // A clean form follows the stored version, so a change made elsewhere shows up at once. The
  // form's values live in its own store, and the version marker has to move with them.
  useEffect(() => {
    if (!isStale || isDirty || !broadcast) return
    form.reset(getBroadcastFormValues(broadcast))
    // oxlint-disable-next-line react/set-state-in-effect
    setBaseVersion(storedVersion)
  }, [isStale, isDirty, broadcast, form, storedVersion])

  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <Card>
        <CardPanel className="flex flex-col gap-4">
          {isStale && isDirty && (
            <Callout
              tone="warning"
              live="polite"
              suffix={
                <Button size="sm" variant="secondary" onClick={loadStoredVersion}>
                  Load it
                </Button>
              }
            >
              <CalloutText>
                Someone saved a newer version while you edited. Saving yours replaces it, and
                loading it discards your changes.
              </CalloutText>
            </Callout>
          )}

          <Form form={form} className="flex flex-col gap-4">
            <form.AppField name="subject">
              {field => <field.TextField label="Subject" maxLength={200} />}
            </form.AppField>

            <form.AppField name="preheader">
              {field => (
                <field.TextField
                  label="Preheader"
                  description="Optional. The line an inbox shows after the subject."
                  maxLength={200}
                />
              )}
            </form.AppField>

            <div className="grid gap-4 sm:grid-cols-2">
              <form.AppField name="topic">
                {field => (
                  <field.SelectField
                    label="Topic"
                    description="Its subscribers get the broadcast."
                    items={marketingTopics}
                    placeholder="Pick a marketing topic"
                  />
                )}
              </form.AppField>

              <form.AppField name="warmupCap">
                {field => (
                  <field.NumberField
                    label="Warm-up cap"
                    description="Optional. The most recipients this send reaches."
                    nullable
                    min={1}
                  />
                )}
              </form.AppField>
            </div>

            <form.AppField name="body">
              {field => (
                <field.TextareaField
                  label="Body"
                  description={BROADCAST_BODY_RULE}
                  rows={22}
                  className="font-mono text-sm"
                />
              )}
            </form.AppField>

            <div className="flex justify-end">
              <form.SubmitButton>
                {broadcast?.status === "awaiting_approval" ? "Save as draft" : "Save draft"}
              </form.SubmitButton>
            </div>
          </Form>
        </CardPanel>
      </Card>

      <form.Subscribe
        selector={state => ({
          subject: state.values.subject,
          preheader: state.values.preheader,
          body: state.values.body,
        })}
      >
        {content => <BroadcastPreview workspace={workspace} content={content} />}
      </form.Subscribe>
    </div>
  )
}
