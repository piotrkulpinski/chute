import { Dialog, DialogContent, DialogTrigger } from "@underpin/ui/dialog"
import { DisabledReason } from "@underpin/ui/disabled-reason"
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react"

interface FormDialogButtonProps {
  /** The button that opens the dialog. */
  trigger: ReactElement
  /** Why the button cannot open the dialog yet, shown in a tooltip on the button. */
  disabledReason?: string
  size?: ComponentProps<typeof DialogContent>["size"]
  /** The dialog's content, given a function that closes the dialog once the form is done. */
  children: (close: () => void) => ReactNode
}

/** A button and the dialog it opens. The content mounts fresh on every opening. */
export function FormDialogButton({
  trigger,
  disabledReason,
  size,
  children,
}: FormDialogButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DisabledReason reason={disabledReason}>
        <DialogTrigger render={trigger} />
      </DisabledReason>

      <DialogContent size={size}>{children(() => setOpen(false))}</DialogContent>
    </Dialog>
  )
}
