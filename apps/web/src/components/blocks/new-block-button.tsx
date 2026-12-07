import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@underpin/ui/button"
import { Dialog, DialogContent } from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { useState } from "react"
import { toast } from "sonner"
import { FormDialogBody } from "~/components/form-dialog-body"
import { orpc } from "~/lib/api"
import { BLOCK_ACTIONS, BLOCK_KINDS, invalidateBlocks, newBlockSchema } from "~/lib/blocks"
import { submit, useAppForm } from "~/lib/forms"
import { PlusIcon } from "~/lib/icons"

interface NewBlockFormProps {
  onDone: () => void
}

/** The dialog's body: block or allow, an address or a domain, and why. */
function NewBlockForm({ onDone }: NewBlockFormProps) {
  const queryClient = useQueryClient()
  const create = useMutation(
    orpc.blocks.create.mutationOptions({ onSuccess: () => invalidateBlocks(queryClient) }),
  )

  const form = useAppForm({
    defaultValues: { action: "block", kind: "address", value: "", note: "" },
    validators: { onDynamic: newBlockSchema },
    onSubmit: async ({ value, formApi }) => {
      const input = newBlockSchema.parse(value)
      const created = await submit(formApi, () =>
        create.mutateAsync({
          action: input.action,
          kind: input.kind,
          value: input.value,
          // An empty note field means the row has none.
          note: input.note || undefined,
        }),
      )
      if (!created) return

      const verb = input.action === "allow" ? "allowed" : "blocked"
      toast.success(`${BLOCK_KINDS[input.kind]} ${verb}`)
      onDone()
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="Block or allow an address or a domain"
        description="No workspace sends to a blocked one or adds it as a new contact. An allowed one passes the disposable domain check, and a block still wins. A domain covers its subdomains too."
        submit={<form.SubmitButton>Add</form.SubmitButton>}
      >
        <form.AppField name="action">
          {field => <field.SelectField label="Action" items={BLOCK_ACTIONS} />}
        </form.AppField>

        <form.AppField name="kind">
          {field => <field.SelectField label="Kind" items={BLOCK_KINDS} />}
        </form.AppField>

        <form.Subscribe selector={state => state.values.kind}>
          {kind => (
            <form.AppField name="value">
              {field => (
                <field.TextField
                  label={kind === "domain" ? "Domain" : "Address"}
                  maxLength={320}
                  placeholder={kind === "domain" ? "example.com" : "jane@example.com"}
                />
              )}
            </form.AppField>
          )}
        </form.Subscribe>

        <form.AppField name="note">
          {field => (
            <field.TextareaField label="Note" description="Optional. Why you add it." rows={2} />
          )}
        </form.AppField>
      </FormDialogBody>
    </Form>
  )
}

/** The page header's Add button and the dialog it opens. */
export function NewBlockButton() {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button prefix={<PlusIcon />} onClick={() => setOpen(true)}>
        Add…
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <NewBlockForm onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  )
}
