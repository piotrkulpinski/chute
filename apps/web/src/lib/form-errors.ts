import { ORPCError } from "@orpc/client"

interface StandardIssue {
  message: string
  path?: (PropertyKey | { key: PropertyKey })[]
}

/**
 * Sorts a failed request into what each part of a form shows: an oRPC input issue lands on the
 * field its path names, a `CONFLICT` on the field `conflictField` names, and whatever is left is
 * the message for the form as a whole. Only fields the form has count, so an issue about a
 * value the form adds itself (the workspace) still surfaces as a message.
 */
export function sortErrors(error: unknown, known: string[], conflictField?: string) {
  const fields: Record<string, string> = {}
  let message: string | undefined =
    error instanceof Error
      ? error.message
      : "Couldn’t reach the server. Check your connection and try again."

  if (error instanceof ORPCError) {
    const issues = (error.data as { issues?: StandardIssue[] } | undefined)?.issues ?? []
    for (const issue of issues) {
      const path = issue.path
        ?.map(segment => (typeof segment === "object" ? segment.key : segment))
        .join(".")
      if (path && known.includes(path)) fields[path] ??= issue.message
    }

    if (error.code === "CONFLICT" && conflictField && known.includes(conflictField)) {
      fields[conflictField] ??= error.message
    }
  }

  if (Object.keys(fields).length) message = undefined

  return { message, fields }
}
