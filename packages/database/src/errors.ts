/**
 * Whether Prisma refused a write for breaking a unique constraint (`P2002`). Read by shape, so
 * the check holds for the client with or without its extensions.
 */
export function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002"
}
