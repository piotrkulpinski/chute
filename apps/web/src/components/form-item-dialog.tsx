import { Dialog, DialogContent, useDialogValue } from "@underpin/ui/dialog"
import { Fragment, type ReactNode } from "react"

interface FormItemDialogProps<T extends { id: string }> {
  /** The list item the form is about, or null while the dialog is closed. */
  item: T | null
  onClose: () => void
  /** The form for the item. It mounts fresh for each item, so no state carries over. */
  children: (item: T) => ReactNode
}

/**
 * A dialog that holds a form about one list item, such as a row's edit form. It keeps the last
 * item on screen through the close animation.
 */
export function FormItemDialog<T extends { id: string }>({
  item,
  onClose,
  children,
}: FormItemDialogProps<T>) {
  const shown = useDialogValue(item)

  return (
    <Dialog open={item !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent>
        {shown && <Fragment key={shown.id}>{children(shown)}</Fragment>}
      </DialogContent>
    </Dialog>
  )
}
