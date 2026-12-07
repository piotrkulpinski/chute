import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Dialog, DialogContent, useDialogValue } from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { toast } from "sonner"
import { FormDialogBody } from "~/components/form-dialog-body"
import { orpc } from "~/lib/api"
import { submit, useAppForm } from "~/lib/forms"
import {
  invalidateSuppressions,
  removeSuppressionSchema,
  SUPPRESSION_REASONS,
  type Suppression,
} from "~/lib/suppressions"

/**
 * What removing the suppression does, in every workspace for an account-wide one. A complaint
 * keeps the contact unsubscribed from every topic, so the dialog says that only email without a
 * topic can reach the address again.
 */
function getDescription(suppression: Suppression) {
  const reason = SUPPRESSION_REASONS[suppression.reason].toLowerCase()
  const scope = suppression.workspaceId === null ? "every workspace" : "this workspace"
  const intro = `${suppression.email} was suppressed after a ${reason}. Removing it lets ${scope} send to the address again, which can hurt the sending reputation.`

  if (suppression.reason === "complaint") {
    return `${intro} The contact stays unsubscribed from every topic, so only email without a topic reaches it until the contact opts in again.`
  }

  return `${intro} Its topic choices stay as they are.`
}

interface RemoveSuppressionFormProps {
  workspace: string
  suppression: Suppression
  onDone: () => void
}

function RemoveSuppressionForm({ workspace, suppression, onDone }: RemoveSuppressionFormProps) {
  const queryClient = useQueryClient()
  const remove = useMutation(
    orpc.suppressions.remove.mutationOptions({
      onSuccess: () => invalidateSuppressions(queryClient),
    }),
  )

  const form = useAppForm({
    defaultValues: { note: "" },
    validators: { onDynamic: removeSuppressionSchema },
    onSubmit: async ({ value, formApi }) => {
      const input = removeSuppressionSchema.parse(value)
      const removed = await submit(formApi, () =>
        remove.mutateAsync({ workspace, id: suppression.id, note: input.note }),
      )
      if (!removed) return

      toast.success("Suppression removed")
      onDone()
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="Remove this suppression?"
        description={getDescription(suppression)}
        submit={<form.SubmitButton>Remove suppression</form.SubmitButton>}
      >
        <form.AppField name="note">
          {field => (
            <field.TextareaField
              label="Reason"
              description="Kept in the log with your name."
              rows={3}
              placeholder="The reader fixed their mailbox and asked to get email again."
            />
          )}
        </form.AppField>
      </FormDialogBody>
    </Form>
  )
}

interface RemoveSuppressionDialogProps {
  workspace: string
  /** The suppression to remove, or null while the dialog is closed. */
  suppression: Suppression | null
  onClose: () => void
}

/** Asks for the reason a suppression is removed, then removes it. */
export function RemoveSuppressionDialog({
  workspace,
  suppression,
  onClose,
}: RemoveSuppressionDialogProps) {
  const shown = useDialogValue(suppression)

  return (
    <Dialog open={suppression !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent>
        {shown && (
          <RemoveSuppressionForm
            key={shown.id}
            workspace={workspace}
            suppression={shown}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
