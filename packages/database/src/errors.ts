// Check the error by shape so the same test works with Prisma client extensions.
export function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002"
}
