import { toError } from "@underpin/utils"
import { type ExternalToast, toast } from "sonner"

/**
 * Shows a failure until it is dismissed: sonner has no per-type duration, so a failure that
 * dismissed itself would take the only account of itself with it.
 */
export function toastFailure(message: string, options: ExternalToast = {}) {
  toast.error(message, { duration: Infinity, ...options })
}

/** A request's failure, as a mutation's `onError`: `onError: toastError`. */
export function toastError(error: unknown) {
  toastFailure(toError(error).message)
}
