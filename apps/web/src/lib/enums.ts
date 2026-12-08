/**
 * Generic helpers for a set of string values named by a label record. They belong in
 * `@underpin/utils`.
 */

/** The keys of a label record, as the tuple `z.enum` takes: `{ bounce: "Hard bounce" }`. */
export function getEnumValues<Value extends string>(labels: Record<Value, unknown>) {
  return Object.keys(labels) as [Value, ...Value[]]
}

/** Whether a string is one of `values`, such as a filter value read from the URL. */
export function isOneOf<Value extends string>(
  values: readonly Value[],
  value: string,
): value is Value {
  return (values as readonly string[]).includes(value)
}
