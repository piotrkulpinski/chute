import { formatRejectReason, type RejectReason } from "@chute/core/address-checks"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { rejectReason } from "./schemas"

/** The refusals more than one router throws. */

/**
 * The error a procedure that runs the address checks declares, so OpenAPI lists its 422. The code
 * `ADDRESS_REJECTED` and the reason in `data` let an app tell a refused address from a malformed
 * request (400) and never retry it.
 */
export const ADDRESS_REJECTED_ERRORS = {
  ADDRESS_REJECTED: {
    status: 422,
    message: "Chute refused the address.",
    data: z.object({
      reason: rejectReason,
      messageId: z
        .string()
        .optional()
        .describe("The `failed` message a send stored for the refused address."),
    }),
  },
}

/** The refusal of an address the checks rejected. A send passes the `failed` message it stored. */
export function getAddressRejectedError(reason: RejectReason, messageId?: string) {
  return new ORPCError("ADDRESS_REJECTED", {
    status: 422,
    message: formatRejectReason(reason),
    data: { reason, ...(messageId !== undefined && { messageId }) },
  })
}

/** The 404 of a missing row, such as `No topic "tp_…".` */
export function getNotFoundError(noun: string, id: string) {
  return new ORPCError("NOT_FOUND", { message: `No ${noun} "${id}".` })
}

/** The 400 of a topic key the workspace does not have. */
export function getUnknownTopicError(key: string) {
  return new ORPCError("BAD_REQUEST", { message: `The workspace has no topic "${key}".` })
}
