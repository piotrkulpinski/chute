/**
 * The value with its last character changed. A token ends in its signature, and so does a URL
 * that ends in a token, so the result never verifies. A fixed replacement character would leave
 * one value in 64 unchanged.
 */
export function tamper(value: string) {
  return `${value.slice(0, -1)}${value.endsWith("A") ? "B" : "A"}`
}
