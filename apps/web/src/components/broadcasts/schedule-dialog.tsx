import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useAppForm } from "@underpin/ui/app-form"
import { Button } from "@underpin/ui/button"
import { FormDialogBody } from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { toast } from "sonner"
import { FormDialogButton } from "~/components/form-dialog-button"
import { orpc } from "~/lib/api"
import { invalidateBroadcasts, scheduleSchema } from "~/lib/broadcasts"
import { submit } from "~/lib/forms"

interface ScheduleFormProps {
  workspace: string
  broadcastId: string
  onDone: () => void
}

const WHEN_OPTIONS = [
  { value: "now", label: "Once approved", description: "It sends as soon as it is approved." },
  { value: "later", label: "At a set time", description: "It sends at that time, once approved." },
]

function ScheduleForm({ workspace, broadcastId, onDone }: ScheduleFormProps) {
  const queryClient = useQueryClient()
  const schedule = useMutation(
    orpc.broadcasts.schedule.mutationOptions({
      onSuccess: () => invalidateBroadcasts(queryClient),
    }),
  )

  const form = useAppForm({
    defaultValues: { when: "now" as "now" | "later", at: "" },
    validators: { onDynamic: scheduleSchema },
    onSubmit: async ({ value, formApi }) => {
      const scheduled = await submit(formApi, () =>
        schedule.mutateAsync({
          workspace,
          id: broadcastId,
          // A `datetime-local` value has no zone, so the browser reads it in the person's own.
          scheduledAt: value.when === "later" ? new Date(value.at) : null,
        }),
      )
      if (!scheduled) return

      toast.success("Sent for approval")
      onDone()
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="Schedule this broadcast?"
        description="It waits for approval in this app and sends nothing until a person approves it. Changing it afterwards moves it back to drafts."
        submit={<form.SubmitButton>Send for approval</form.SubmitButton>}
      >
        <form.AppField name="when">
          {field => <field.RadioCardField label="When" options={WHEN_OPTIONS} />}
        </form.AppField>

        <form.Subscribe selector={state => state.values.when}>
          {when =>
            when === "later" && (
              <form.AppField name="at">
                {field => <field.TextField label="Send at" type="datetime-local" />}
              </form.AppField>
            )
          }
        </form.Subscribe>
      </FormDialogBody>
    </Form>
  )
}

interface ScheduleButtonProps {
  workspace: string
  broadcastId: string
  /** Why it cannot be scheduled yet, such as a missing topic. */
  disabledReason?: string
}

/** The Schedule button and the dialog it opens. */
export function ScheduleButton({ workspace, broadcastId, disabledReason }: ScheduleButtonProps) {
  return (
    <FormDialogButton trigger={<Button>Schedule…</Button>} disabledReason={disabledReason}>
      {close => <ScheduleForm workspace={workspace} broadcastId={broadcastId} onDone={close} />}
    </FormDialogButton>
  )
}
