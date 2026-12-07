import {
  CONTACT_PROPERTY_MAX_OPTIONS,
  CONTACT_PROPERTY_NAME_MAX_LENGTH,
  CONTACT_PROPERTY_NAME_RULE,
  CONTACT_PROPERTY_TYPES,
  type ContactPropertyType,
  isContactPropertyName,
} from "@chute/core/contact-properties"
import type { QueryClient } from "@tanstack/react-query"
import { slugify } from "@underpin/utils"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppOutputs } from "~/lib/api-contract"

/** One property of the workspace's schema. */
export type ContactProperty = AppOutputs["contactProperties"]["list"]["data"][number]

/** Each type as the schema's form and list name it. */
export const PROPERTY_TYPE_LABELS = {
  string: "Text",
  number: "Number",
  boolean: "Yes or no",
  date: "Date",
  enum: "One of a list",
} as const satisfies Record<ContactPropertyType, string>

/** The workspace's property schema. */
export function contactPropertiesQuery(workspace: string) {
  return orpc.contactProperties.list.queryOptions({
    input: { workspace },
    select: ({ data }) => data,
  })
}

/** A schema change stales the schema and the contacts, whose values it may have removed. */
export async function invalidateContactProperties(queryClient: QueryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.contactProperties.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.contacts.key() }),
  ])
}

/** The options of an `enum` property, typed one per line, each kept once whatever its case. */
export function parseOptions(text: string) {
  const options = text
    .split("\n")
    .map(option => option.trim())
    .filter(Boolean)
  return options.filter(
    (option, index) =>
      options.findIndex(other => other.toLowerCase() === option.toLowerCase()) === index,
  )
}

const label = z
  .string()
  .trim()
  .min(1, "Give the property a label.")
  .max(100, "Use at most 100 characters.")

const optionsText = z
  .string()
  .refine(
    text => parseOptions(text).length <= CONTACT_PROPERTY_MAX_OPTIONS,
    `List at most ${CONTACT_PROPERTY_MAX_OPTIONS} options.`,
  )

/** The New property form. The API checks the same rules. */
export const newPropertySchema = z
  .object({
    label,
    name: z.string().refine(isContactPropertyName, CONTACT_PROPERTY_NAME_RULE),
    type: z.enum(CONTACT_PROPERTY_TYPES),
    options: optionsText,
  })
  .refine(value => value.type !== "enum" || parseOptions(value.options).length > 0, {
    message: "List at least one option, one per line.",
    path: ["options"],
  })

/** The Edit property form: the label, and an `enum` property's options. */
export const editPropertySchema = z.object({ label, options: optionsText })

/** A property name derived from its label: `Renews on` becomes `renews_on`. */
export function formatPropertyName(text: string) {
  return slugify(text)
    .replaceAll("-", "_")
    .replace(/^(\d)/, "p_$1")
    .slice(0, CONTACT_PROPERTY_NAME_MAX_LENGTH)
}
