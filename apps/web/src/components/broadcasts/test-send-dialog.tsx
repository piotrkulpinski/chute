import { useMutation } from "@tanstack/react-query"
import { Button } from "@underpin/ui/button"
import { Dialog, DialogContent } from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { pluralize } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { FormDialogBody } from "~/components/form-dialog-body"
import { orpc } from "~/lib/api"
import { parseAddresses, testSendSchema } from "~/lib/broadcasts"
import { submit, useAppForm } from "~/lib/forms"
import { SendingIcon } from "~/lib/icons"

interface TestSendFormProps {
  workspace: string
  broadcastId: string
  onDone: () => void
}

/** How the toast sums up the copies: how many went out, and how many were held back. */
function formatTestOutcome(statuses: string[]) {
  const queued = statuses.filter(status => status === "queued").length
  const held = statuses.length - queued
  const sent = `${queued} test ${pluralize(queued, "copy", "copies")} sent`

  return held === 0
    ? sent
    : `${sent}, ${held} held back by the suppression list or the address checks`
}

function TestSendForm({ workspace, broadcastId, onDone }: TestSendFormProps) {
  const sendTest = useMutation(orpc.broadcasts.sendTest.mutationOptions())

  const form = useAppForm({
    defaultValues: { to: "" },
    validators: { onDynamic: testSendSchema },
    onSubmit: async ({ value, formApi }) => {
      const sent = await submit(formApi, () =>
        sendTest.mutateAsync({ workspace, id: broadcastId, to: parseAddresses(value.to) }),
      )
      if (!sent) return

      toast.success(formatTestOutcome(sent.data.map(message => message.status)))
      onDone()
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="Send a test"
        description="Sends the broadcast as it is saved through the marketing stream, without an unsubscribe link. The messages log shows each copy."
        submit={<form.SubmitButton>Send test</form.SubmitButton>}
      >
        <form.AppField name="to">
          {field => (
            <field.TextareaField
              label="Addresses"
              description="Up to 5, separated by commas or new lines."
              rows={3}
              placeholder="you@example.com"
            />
          )}
        </form.AppField>
      </FormDialogBody>
    </Form>
  )
}

interface TestSendButtonProps {
  workspace: string
  broadcastId: string
}

/** The Send test button and the dialog it opens. */
export function TestSendButton({ workspace, broadcastId }: TestSendButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button variant="secondary" prefix={<SendingIcon />} onClick={() => setOpen(true)}>
        Send test…
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <TestSendForm
            workspace={workspace}
            broadcastId={broadcastId}
            onDone={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  )
}
