import {
  CONTACT_PROPERTY_MAX_OPTIONS,
  CONTACT_PROPERTY_NAME_MAX_LENGTH,
  CONTACT_PROPERTY_NAME_RULE,
  CONTACT_PROPERTY_OPTION_MAX_LENGTH,
  isContactPropertyName,
} from "@chute/core/contact-properties"
import {
  createContactProperty,
  deleteContactProperty,
  listContactProperties,
  updateContactProperty,
} from "@chute/database/contact-properties"
import { isUniqueViolation } from "@chute/database/errors"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { adminProcedure, authedProcedure, workspaceMiddleware } from "../procedures"
import { contactPropertyOutput, contactPropertyType, workspaceInput } from "../schemas"

/** A workspace's contact property schema: the fields a contact's `properties` may hold. */

const label = z.string().trim().min(1).max(100)

const options = z
  .array(z.string().trim().min(1).max(CONTACT_PROPERTY_OPTION_MAX_LENGTH))
  .max(CONTACT_PROPERTY_MAX_OPTIONS)
  // A CSV cell matches an option whatever its case, so `Pro` and `pro` would be one option.
  .refine(
    values => new Set(values.map(value => value.toLowerCase())).size === values.length,
    "List each option once, ignoring case.",
  )

const propertyIdInput = workspaceInput.extend({
  id: z.string().min(1).describe("The property's id."),
})

function getMissingPropertyError(id: string) {
  return new ORPCError("NOT_FOUND", { message: `No contact property "${id}".` })
}

export const contactPropertiesRouter = {
  list: authedProcedure
    .meta({ scope: "contacts", readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/contact-properties",
      operationId: "listContactProperties",
      summary: "List a workspace's contact properties",
      description: [
        "The schema every contact's `properties` is checked against, oldest first.",
        "Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(workspaceInput)
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(contactPropertyOutput) }))
    .handler(async ({ context }) => ({ data: await listContactProperties(context.workspace.id) })),

  create: adminProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/contact-properties",
      successStatus: 201,
      operationId: "createContactProperty",
      summary: "Add a contact property",
      description: [
        "The name and the type are fixed once created. An `enum` property needs its options.",
        "Needs the `admin` scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        name: z
          .string()
          .max(CONTACT_PROPERTY_NAME_MAX_LENGTH)
          .refine(isContactPropertyName, CONTACT_PROPERTY_NAME_RULE)
          .describe("The key in a contact's `properties`, such as `plan`."),
        type: contactPropertyType,
        label,
        options: options.default([]).describe("The allowed values, for an `enum` property only."),
      }),
    )
    .use(workspaceMiddleware)
    .output(contactPropertyOutput)
    .handler(async ({ input, context }) => {
      if (input.type === "enum" && input.options.length === 0) {
        throw new ORPCError("BAD_REQUEST", { message: "Give an enum property its options." })
      }
      if (input.type !== "enum" && input.options.length > 0) {
        throw new ORPCError("BAD_REQUEST", { message: "Only an enum property takes options." })
      }

      try {
        return await createContactProperty({
          workspaceId: context.workspace.id,
          name: input.name,
          type: input.type,
          label: input.label,
          options: input.options,
        })
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        throw new ORPCError("CONFLICT", {
          message: `The workspace already has a property "${input.name}".`,
        })
      }
    }),

  update: adminProcedure
    .route({
      method: "PATCH",
      path: "/workspaces/{workspace}/contact-properties/{id}",
      operationId: "updateContactProperty",
      summary: "Change a contact property",
      description: [
        "Changes the label, or an `enum` property's options.",
        "An option contacts still hold cannot be removed. Needs the `admin` scope.",
      ].join(" "),
    })
    .input(propertyIdInput.extend({ label: label.optional(), options: options.optional() }))
    .use(workspaceMiddleware)
    .output(contactPropertyOutput)
    .handler(async ({ input, context }) => {
      if (input.options?.length === 0) {
        throw new ORPCError("BAD_REQUEST", { message: "Keep at least one option." })
      }

      const result = await updateContactProperty({
        workspaceId: context.workspace.id,
        id: input.id,
        label: input.label,
        options: input.options,
      })
      if (!result) throw getMissingPropertyError(input.id)
      if ("notEnum" in result) {
        throw new ORPCError("BAD_REQUEST", { message: "Only an enum property takes options." })
      }

      if ("inUse" in result) {
        const removed = result.removed.map(option => `"${option}"`).join(", ")
        throw new ORPCError("CONFLICT", {
          message: `${result.inUse} contacts still hold ${removed}. Change their value first.`,
        })
      }

      return result.property
    }),

  // Off the MCP server: it erases the property's value from every contact, which a person
  // decides in the web app, never an agent as a side step.
  delete: adminProcedure
    .meta({ mcp: false })
    .route({
      method: "DELETE",
      path: "/workspaces/{workspace}/contact-properties/{id}",
      operationId: "deleteContactProperty",
      summary: "Delete a contact property",
      description: [
        "Removes the property and its value from every contact. This cannot be undone.",
        "Needs the `admin` scope.",
      ].join(" "),
    })
    .input(propertyIdInput)
    .use(workspaceMiddleware)
    .output(contactPropertyOutput)
    .handler(async ({ input, context }) => {
      const property = await deleteContactProperty({
        workspaceId: context.workspace.id,
        id: input.id,
      })
      if (!property) throw getMissingPropertyError(input.id)

      return property
    }),
}
