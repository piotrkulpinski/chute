import { deleteUnconfirmedContacts } from "@chute/database/consents"
import { z } from "zod"
import { CONFIRMATION_MS } from "../lib/double-opt-in"
import { defineJob } from "../lib/jobs"

/**
 * Once a day, deletes the `pending` contacts whose double opt-in request went unconfirmed for
 * longer than a confirmation link works. Their consent rows stay as the record of the request.
 */

/** Deletes the pending contacts without a request within a confirmation link's lifetime. */
export async function deletePendingContacts(now = new Date()) {
  const cutoff = new Date(now.getTime() - CONFIRMATION_MS)
  const count = await deleteUnconfirmedContacts(cutoff)
  if (count > 0) console.info(`Deleted ${count} pending contacts that never confirmed`)
}

// A failed run retries twice an hour apart: the next day's run catches up in any case.
defineJob({
  name: "contacts.delete-pending",
  input: z.object({}),
  retry: { retryLimit: 2, retryDelay: 3600, retryBackoff: false, expireInSeconds: 600 },
  schedule: "30 3 * * *",
  handler: () => deletePendingContacts(),
})
