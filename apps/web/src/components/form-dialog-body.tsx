import { DialogBody, DialogClose, DialogFooter, DialogHeader } from "@underpin/ui/dialog"
import type { ReactNode } from "react"

interface FormDialogBodyProps {
  title: string
  description: ReactNode
  /** The form's submit button, which names what it does: "Create API key". */
  submit: ReactNode
  /** The form's fields. */
  children: ReactNode
}

/**
 * The inside of a dialog that holds a form: its heading and fields, then Cancel and the submit
 * button. Rendered inside the form, which wraps the dialog's body and footer both.
 */
export function FormDialogBody({ title, description, submit, children }: FormDialogBodyProps) {
  return (
    <>
      <DialogBody>
        <DialogHeader title={title} description={description} />
        {children}
      </DialogBody>

      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
        {submit}
      </DialogFooter>
    </>
  )
}
