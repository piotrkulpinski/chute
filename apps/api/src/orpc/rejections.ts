import { formatRejectReason, type RejectReason } from "@chute/core/address-checks"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { rejectReason } from "./schemas"

/**
 * The refusal of an address the checks rejected: 422 with the code `ADDRESS_REJECTED` and the
 * reason in `data`, so an app tells it from a malformed request (400) and never retries it. A
 * send passes the id of the `failed` message it stored.
 */

/** The error a procedure that runs the address checks declares, so OpenAPI lists its 422. */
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

export function getAddressRejectedError(reason: RejectReason, messageId?: string) {
  return new ORPCError("ADDRESS_REJECTED", {
    status: 422,
    message: formatRejectReason(reason),
    data: { reason, ...(messageId !== undefined && { messageId }) },
  })
}
