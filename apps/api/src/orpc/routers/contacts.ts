import { formatRejectReason, type RejectReason } from "@chute/core/address-checks"
import {
  CONTACT_PROPERTY_OPERATORS,
  type ContactPropertyIssue,
  formatContactPropertyIssues,
  resolveContactPropertyConditions,
} from "@chute/core/contact-properties"
import {
  CONTACT_COPY_FIELDS,
  CONTACT_NAME_MAX_LENGTH,
  CONTACT_SOURCE_MAX_LENGTH,
  formatContactsCsv,
  MAX_BULK_CONTACTS,
  MAX_CONTACT_SEARCH_EMAILS,
  MAX_EXPORT_CONTACTS,
  MAX_IMPORT_CSV_BYTES,
  MAX_IMPORT_ROWS,
  mergeCopiedContacts,
  readContactImport,
} from "@chute/core/contacts"
import { parseCsv } from "@chute/core/csv"
import { normalizeEmail } from "@chute/core/email"
import { requestSubscription } from "@chute/database/consents"
import { listContactProperties } from "@chute/database/contact-properties"
import {
  type ContactInput,
  countContacts,
  createContact,
  deleteContact,
  findContact,
  getContactsByEmails,
  listAllContacts,
  listContacts,
  listContactSources,
  upsertContact,
  type RejectedContact,
  upsertContacts,
} from "@chute/database/contacts"
import { getTopicsByKeys } from "@chute/database/topics"
import { ORPCError } from "@orpc/server"
import { getErrorMessage } from "@underpin/utils"
import { z } from "zod"
import { checkAddresses, findRejectReason } from "../../lib/address-checks"
import { copyContacts } from "../../lib/contact-copy"
import { sendConfirmationEmail } from "../../lib/double-opt-in"
import { adminProcedure, authedProcedure, workspaceMiddleware } from "../procedures"
import {
  ADDRESS_REJECTED_ERRORS,
  getAddressRejectedError,
  getNotFoundError,
  getUnknownTopicError,
} from "../rejections"
import {
  contactKeyInput,
  contactOutput,
  contactStatus,
  getEnumFilter,
  pageInput,
  rejectReason,
  workspaceInput,
} from "../schemas"

/** A workspace's contacts: the people it sends to, with their properties. */

/** How many topics one subscribe request may name. */
const MAX_SUBSCRIBE_TOPICS = 20

// Bun closes a request that sends nothing for 10 seconds. An import writes up to 10,000 contacts
// one after another, which takes longer, so an authenticated import gets this many seconds.
const IMPORT_TIMEOUT_SECONDS = 180

const contactsProcedure = authedProcedure.meta({ scope: "contacts" })

const readProcedure = contactsProcedure.meta({ readOnly: true })

const name = z.string().trim().min(1).max(CONTACT_NAME_MAX_LENGTH).nullable().optional()

const CONTACT_SOURCE = z.string().trim().min(1).max(CONTACT_SOURCE_MAX_LENGTH)

const contactInput = z.object({
  email: z.email().describe("The contact's address. Stored lowercased."),
  firstName: name.describe("Null clears it. Left out, it stays as it is."),
  lastName: name.describe("Null clears it. Left out, it stays as it is."),
  properties: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .optional()
    .describe(
      "Values keyed by property name, each of the property's type. A null removes the property, and one left out stays as it is.",
    ),
  source: CONTACT_SOURCE.optional().describe(
    "Where the contact came from, such as `signup-form`. Kept only on create.",
  ),
})

const conditionInput = z.object({
  property: z.string().min(1).describe("A property name from the schema."),
  operator: z.enum(CONTACT_PROPERTY_OPERATORS),
  value: z
    .union([z.string(), z.number(), z.boolean()])
    .optional()
    .describe("Read as the property's type. Left out for `exists` and `notExists`."),
})

const filterInput = workspaceInput.extend({
  query: z
    .string()
    .trim()
    .max(320)
    .optional()
    .describe("Part of the address or the name, or an id."),
  status: getEnumFilter(contactStatus).describe("Only contacts in one of these statuses."),
  source: z
    .union([z.array(CONTACT_SOURCE), CONTACT_SOURCE.transform(value => [value])])
    .optional()
    .describe(
      "Match any selected source exactly. Use `source=hero` or `source[]=hero&source[]=footer`.",
    ),
  where: z
    .array(conditionInput)
    .max(20)
    .optional()
    .describe(
      "Property conditions, all of which must hold. In a query string: `where[0][property]=plan&where[0][operator]=eq&where[0][value]=pro`.",
    ),
})

type FilterInput = z.infer<typeof filterInput>

/** A contact write's own fields, without the workspace it names. */
function getContactInput(input: z.infer<typeof contactInput>): ContactInput {
  return {
    email: input.email,
    firstName: input.firstName,
    lastName: input.lastName,
    properties: input.properties,
    source: input.source,
  }
}

/** A refusal for properties that break the schema, with each issue in `data`. */
function getIssuesError(issues: ContactPropertyIssue[]) {
  return new ORPCError("BAD_REQUEST", {
    message: formatContactPropertyIssues(issues),
    data: { issues },
  })
}

/** The list filter in the database's terms, its conditions checked against the schema. */
async function getFilter(workspaceId: string, input: FilterInput) {
  const definitions = input.where?.length ? await listContactProperties(workspaceId) : []
  const { conditions, issues } = resolveContactPropertyConditions(definitions, input.where ?? [])
  if (issues.length > 0) throw getIssuesError(issues)

  return {
    workspaceId,
    query: input.query,
    statuses: input.status,
    sources: input.source,
    conditions,
  }
}

/**
 * The workspace's topics for the keys a request names, without repeats and in the order named,
 * or a 400 for a key the workspace does not have.
 */
async function getRequestedTopics(workspaceId: string, keys: string[]) {
  const unique = [...new Set(keys)]
  const byKey = new Map(
    (await getTopicsByKeys(workspaceId, unique)).map(topic => [topic.key, topic]),
  )

  return unique.map(key => {
    const topic = byKey.get(key)
    if (!topic) throw getUnknownTopicError(key)

    return topic
  })
}

/** A CSV's rows, or a 400 for text that is no CSV. */
function readCsvRows(csv: string) {
  try {
    return parseCsv(csv)
  } catch (error) {
    throw new ORPCError("BAD_REQUEST", { message: getErrorMessage(error) })
  }
}

/** The rows an import or a bulk upsert refused. */
const rejectedOutput = z.object({
  errors: z.array(z.string()),
  email: z.string().optional(),
  reason: rejectReason
    .optional()
    .describe("Set when the address checks refused the address, which then has no contact."),
})

/** The rows of a CSV that an import or a copy refused, by row number. */
const rejectedRowOutput = rejectedOutput.extend({ row: z.number().int() })

/** A CSV upload: the file's text and where each column goes. */
const csvInput = workspaceInput.extend({
  csv: z.string().min(1).max(MAX_IMPORT_CSV_BYTES).describe("The file's text, header first."),
  mapping: z
    .record(z.string(), z.string())
    .optional()
    .describe("Each column's target, by its header."),
})

/** An input a bulk write refused, with the address checks' reason when they refused it. */
interface RefusedContact extends RejectedContact {
  reason?: RejectReason
}

/**
 * The addresses among these that would create a contact and that the address checks refuse, by
 * their normalized form. An address the workspace has a contact for is left out: the checks
 * guard what comes in, and a stored contact keeps taking updates.
 */
async function getRejectedNewAddresses(workspaceId: string, emails: readonly string[]) {
  const stored = await getContactsByEmails(workspaceId, emails)
  const storedEmails = new Set(stored.map(contact => contact.email))

  return await checkAddresses(emails.map(normalizeEmail).filter(email => !storedEmails.has(email)))
}

/**
 * Refuses a single write that would create a contact at an address the checks reject, with 422
 * and the reason.
 */
async function assertNewAddressAccepted(workspaceId: string, email: string) {
  const reason = (await getRejectedNewAddresses(workspaceId, [email])).get(normalizeEmail(email))
  if (reason) throw getAddressRejectedError(reason)
}

/**
 * Upserts each input as `upsertContacts` does, after the address checks: an input that would
 * create a contact at a refused address is reported in `rejected` by its index, with the reason,
 * and the rest still write.
 */
async function upsertCheckedContacts(workspaceId: string, inputs: readonly ContactInput[]) {
  const rejections = await getRejectedNewAddresses(
    workspaceId,
    inputs.map(input => input.email),
  )
  const refused: RefusedContact[] = []
  const accepted: { input: ContactInput; index: number }[] = []

  for (const [index, input] of inputs.entries()) {
    const email = normalizeEmail(input.email)
    const reason = rejections.get(email)
    if (reason) refused.push({ index, email, errors: [formatRejectReason(reason)], reason })
    else accepted.push({ input, index })
  }

  const written = await upsertContacts(
    workspaceId,
    accepted.map(entry => entry.input),
  )
  const writeRefusals = written.rejected.map(rejected => ({
    ...rejected,
    index: accepted[rejected.index]?.index ?? rejected.index,
  }))

  return {
    ...written,
    rejected: [...refused, ...writeRefusals].toSorted((a, b) => a.index - b.index),
  }
}

export const contactsRouter = {
  list: readProcedure
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/contacts",
      operationId: "listContacts",
      summary: "List a workspace's contacts",
      description: [
        "Newest first, one page at a time, with how many match across every page.",
        "Filter by status, source or properties, or search by address or name.",
        "Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(filterInput.extend(pageInput.shape))
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(contactOutput), total: z.number().int() }))
    .handler(async ({ input, context }) => {
      const filter = await getFilter(context.workspace.id, input)
      return await listContacts({ ...filter, page: input.page, perPage: input.perPage })
    }),

  sources: readProcedure
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/contacts/sources",
      operationId: "listContactSources",
      summary: "List a workspace's contact sources",
      description: "Each source appears once, in alphabetical order. Needs the `contacts` scope.",
    })
    .input(workspaceInput)
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(z.string()) }))
    .handler(async ({ context }) => ({
      data: await listContactSources(context.workspace.id),
    })),

  export: readProcedure
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/contacts/export",
      operationId: "exportContacts",
      summary: "Export contacts as CSV",
      description: [
        "Every contact the filters match, oldest first, as CSV text with one column per property.",
        `At most ${MAX_EXPORT_CONTACTS} contacts: narrow a larger list with the filters.`,
        "Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(filterInput)
    .use(workspaceMiddleware)
    .output(z.object({ csv: z.string(), count: z.number().int() }))
    .handler(async ({ input, context }) => {
      const filter = await getFilter(context.workspace.id, input)
      const count = await countContacts(filter)
      if (count > MAX_EXPORT_CONTACTS) {
        throw new ORPCError("BAD_REQUEST", {
          message: `${count} contacts match. Export at most ${MAX_EXPORT_CONTACTS} at once: narrow the list with filters.`,
        })
      }

      const [contacts, definitions] = await Promise.all([
        listAllContacts(filter),
        listContactProperties(context.workspace.id),
      ])

      return { csv: formatContactsCsv(contacts, definitions), count: contacts.length }
    }),

  search: readProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/contacts/search",
      operationId: "searchContacts",
      summary: "Find contacts by email",
      description: [
        `The contacts for up to ${MAX_CONTACT_SEARCH_EMAILS} addresses, in the order asked.`,
        "An address without a contact is left out. Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        emails: z.array(z.email()).min(1).max(MAX_CONTACT_SEARCH_EMAILS),
      }),
    )
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(contactOutput) }))
    .handler(async ({ input, context }) => ({
      data: await getContactsByEmails(context.workspace.id, input.emails),
    })),

  get: readProcedure
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/contacts/{contact}",
      operationId: "getContact",
      summary: "Get a contact",
      description: "By id or by email address. Needs the `contacts` scope.",
    })
    .input(contactKeyInput)
    .use(workspaceMiddleware)
    .output(contactOutput)
    .handler(async ({ input, context }) => {
      const contact = await findContact({
        workspaceId: context.workspace.id,
        contact: input.contact,
      })
      if (!contact) throw getNotFoundError("contact", input.contact)

      return contact
    }),

  create: contactsProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/contacts",
      successStatus: 201,
      operationId: "createContact",
      summary: "Create a contact",
      description: [
        "Answers 409 when the workspace has a contact with the address: use `upsertContact` to",
        "change one. Properties are checked against the workspace's schema. The address checks",
        "run as on a send: a refused address answers 422 with the code `ADDRESS_REJECTED` and",
        "`data.reason`. Needs the `contacts` scope.",
      ].join(" "),
    })
    .errors(ADDRESS_REJECTED_ERRORS)
    .input(workspaceInput.extend(contactInput.shape))
    .use(workspaceMiddleware)
    .output(contactOutput)
    .handler(async ({ input, context }) => {
      await assertNewAddressAccepted(context.workspace.id, input.email)
      const result = await createContact(context.workspace.id, getContactInput(input))
      if ("issues" in result) throw getIssuesError(result.issues)
      if ("exists" in result) {
        throw new ORPCError("CONFLICT", { message: `A contact "${input.email}" exists already.` })
      }

      return result.contact
    }),

  upsert: contactsProcedure
    .meta({ idempotent: true })
    .route({
      method: "PUT",
      path: "/workspaces/{workspace}/contacts",
      operationId: "upsertContact",
      summary: "Create or update a contact by email",
      description: [
        "Creates the contact for the address, or updates the stored one: a field left out stays,",
        "a null clears it, and the properties merge. Repeating a call changes nothing.",
        "The status never changes here. A new contact's address is checked as on a send: a",
        "refused address answers 422 with the code `ADDRESS_REJECTED` and `data.reason`.",
        "Needs the `contacts` scope.",
      ].join(" "),
    })
    .errors(ADDRESS_REJECTED_ERRORS)
    .input(workspaceInput.extend(contactInput.shape))
    .use(workspaceMiddleware)
    .output(z.object({ contact: contactOutput, created: z.boolean() }))
    .handler(async ({ input, context }) => {
      await assertNewAddressAccepted(context.workspace.id, input.email)
      const result = await upsertContact(context.workspace.id, getContactInput(input))
      if ("issues" in result) throw getIssuesError(result.issues)

      return { contact: result.contact, created: result.isNew }
    }),

  bulkUpsert: contactsProcedure
    .meta({ idempotent: true })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/contacts/bulk",
      operationId: "bulkUpsertContacts",
      summary: "Create or update up to 100 contacts",
      description: [
        `Upserts up to ${MAX_BULK_CONTACTS} contacts in order, each as \`upsertContact\` does.`,
        "A contact whose properties break the schema, or a new contact at an address the checks",
        "refuse (with its `reason`), is listed in `rejected` by its index, and the rest are",
        "still written. Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        contacts: z.array(contactInput).min(1).max(MAX_BULK_CONTACTS),
      }),
    )
    .use(workspaceMiddleware)
    .output(
      z.object({
        created: z.number().int(),
        updated: z.number().int(),
        contacts: z.array(contactOutput),
        rejected: z.array(rejectedOutput.extend({ index: z.number().int() })),
      }),
    )
    .handler(async ({ input, context }) => {
      return await upsertCheckedContacts(context.workspace.id, input.contacts)
    }),

  import: contactsProcedure
    .meta({ idempotent: true })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/contacts/import",
      operationId: "importContacts",
      summary: "Import contacts from CSV",
      description: [
        `Upserts a row per contact from CSV text with a header row, up to ${MAX_IMPORT_ROWS} rows.`,
        "`mapping` maps each column to `email`, `firstName`, `lastName`, `properties.<name>` or",
        "`skip`. Left out, a column named like a field or a property maps to it.",
        "An empty cell leaves the stored value as it is. Each bad row, a new contact at an",
        "address the checks refuse included (with its `reason`), is reported in `rejected` by",
        "its row number, the header being row 1, and the rest still import.",
        "Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(csvInput.extend({ source: contactInput.shape.source.default("import") }))
    .use(workspaceMiddleware)
    .output(
      z.object({
        created: z.number().int(),
        updated: z.number().int(),
        rejected: z.array(rejectedRowOutput),
      }),
    )
    .handler(async ({ input, context }) => {
      context.extendTimeout?.(IMPORT_TIMEOUT_SECONDS)
      const workspaceId = context.workspace.id
      const rows = readCsvRows(input.csv)
      const definitions = await listContactProperties(workspaceId)
      const read = readContactImport(rows, definitions, input.mapping)
      if ("issue" in read) throw new ORPCError("BAD_REQUEST", { message: read.issue })

      const inputs: ContactInput[] = read.contacts.map(contact => ({
        email: contact.email,
        firstName: contact.firstName,
        lastName: contact.lastName,
        properties: contact.properties,
        source: input.source,
      }))
      const written = await upsertCheckedContacts(workspaceId, inputs)

      // A row the schema refused at write time keeps its number in the file.
      const refusedRows = written.rejected.map(({ index, ...rejected }) => ({
        ...rejected,
        row: read.contacts[index]?.row ?? 0,
      }))

      return {
        created: written.created,
        updated: written.updated,
        rejected: [...read.rejected, ...refusedRows].toSorted((a, b) => a.row - b.row),
      }
    }),

  copy: adminProcedure
    .meta({ idempotent: true })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/contacts/copy",
      operationId: "copyContacts",
      summary: "Copy a list from another tool",
      description: [
        "Moves a list from another tool into the workspace, from CSV text with a header row, up",
        `to ${MAX_IMPORT_ROWS} rows. The mapping works as in \`importContacts\`, and a column may`,
        "also map to `status` (`subscribed`, `unsubscribed`, `bounced` or `complained`, empty",
        "for `subscribed`) and `subscribedAt` (the signup time, as an ISO 8601 date).",
        "A copy only tightens: it never subscribes a stored contact or changes its fields or",
        "status, so the strictest state wins across calls and running one twice changes nothing.",
        "Each address gets one outcome: `suppressed` for a bounced or complained address, which",
        "adds that suppression as `createSuppression` does, even for a stored contact, and for a",
        "new address suppressed already; `unsubscribed` for an unsubscribed address, new or",
        "stored, which is opted out of `topics` (a new one is created `active`, so a notification",
        "topic still reaches it); `kept` for a subscribed address the workspace has a contact for;",
        "`rejected` for a bad row or a new address the checks refuse, with its row and `reason`;",
        "`created` for a new contact, `active`, subscribed to `topics`, with a consent of method",
        "`import` dated at its signup time (now without one). An address listed twice in one",
        "file counts once: the strictest status and the earliest signup time win.",
        "`dryRun` answers the same counts and writes nothing. Needs the `admin` scope, since a",
        "bounce suppresses the address in every workspace.",
      ].join(" "),
    })
    .input(
      csvInput.extend({
        topics: z
          .array(z.string().min(1))
          .min(1)
          .max(MAX_SUBSCRIBE_TOPICS)
          .describe(
            "The keys of the topics the list stands for: a new subscribed address joins them, and an unsubscribed one is opted out of them.",
          ),
        source: contactInput.shape.source.default("import"),
        dryRun: z.boolean().default(false).describe("True counts the outcomes and writes nothing."),
      }),
    )
    .use(workspaceMiddleware)
    .output(
      z.object({
        dryRun: z.boolean(),
        created: z.number().int(),
        unsubscribed: z.number().int(),
        kept: z.number().int(),
        suppressed: z.number().int(),
        rejected: z.array(rejectedRowOutput),
      }),
    )
    .handler(async ({ input, context }) => {
      context.extendTimeout?.(IMPORT_TIMEOUT_SECONDS)
      const workspaceId = context.workspace.id
      const topics = await getRequestedTopics(workspaceId, input.topics)
      const rows = readCsvRows(input.csv)
      const definitions = await listContactProperties(workspaceId)
      const read = readContactImport(rows, definitions, input.mapping, CONTACT_COPY_FIELDS)
      if ("issue" in read) throw new ORPCError("BAD_REQUEST", { message: read.issue })

      const copied = await copyContacts({
        workspaceId,
        contacts: mergeCopiedContacts(read.contacts),
        topics,
        source: input.source,
        dryRun: input.dryRun,
      })

      return {
        dryRun: input.dryRun,
        ...copied,
        rejected: [...read.rejected, ...copied.rejected].toSorted((a, b) => a.row - b.row),
      }
    }),

  subscribe: contactsProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/contacts/subscribe",
      operationId: "subscribeContact",
      summary: "Subscribe a contact, with or without double opt-in",
      description: [
        "Call it after a person submits a signup form. With `doubleOptIn` true, the default, Chute",
        "emails a confirmation link, and the contact is subscribed to the topics only once the",
        "person opens it and presses the confirm button on the page, within 7 days. Opening the",
        "link alone confirms nothing. A new address is created as `pending`, and a pending",
        "contact that never confirms is deleted after 7 days. A stored contact keeps its fields",
        "and its status until it confirms, so a contact who unsubscribed can opt in again only by",
        "confirming. With `doubleOptIn` false, a new, pending or active contact is subscribed at",
        "once, and the consent is recorded with the method `api` and the evidence sent. A contact",
        "that unsubscribed (from everything or from a topic named), bounced or complained still",
        "gets the confirmation email instead.",
        "`result` says what happened: `subscribed` when the contact was subscribed at once (no",
        "email), `pending_confirmation` when the request was stored, with the email in",
        "`messageId`. An address gets one confirmation email an hour and three a week at most",
        "while it confirms none, whatever the topics: a request over that limit is stored as",
        "evidence and answers a null `messageId`, and the earlier link still works.",
        "`already_subscribed` when an active contact already gets every topic named (no email),",
        "and `suppressed` when the address is on a suppression list (no email, nothing stored).",
        "The address is checked first, as on a send: a refused address answers 422 with the",
        "code `ADDRESS_REJECTED` and `data.reason`, and nothing is stored.",
        "Answers 400 for an unknown topic, or a workspace without a transactional sender or a",
        "public domain. Needs the `contacts` scope.",
      ].join(" "),
    })
    .errors(ADDRESS_REJECTED_ERRORS)
    .input(
      workspaceInput.extend({
        ...contactInput.shape,
        firstName: contactInput.shape.firstName.describe("Stored only when the contact is new."),
        lastName: contactInput.shape.lastName.describe("Stored only when the contact is new."),
        properties: contactInput.shape.properties.describe(
          "Values keyed by property name, stored only when the contact is new.",
        ),
        topics: z
          .array(z.string().min(1))
          .max(MAX_SUBSCRIBE_TOPICS)
          .default([])
          .describe("The keys of the topics to subscribe to once the person confirms."),
        doubleOptIn: z
          .boolean()
          .default(true)
          .describe(
            "False subscribes the contact at once, without a confirmation email, when the app collected consent itself.",
          ),
        ipAddress: z
          .union([z.ipv4(), z.ipv6()])
          .optional()
          .describe("The address the form was submitted from, kept as consent evidence."),
        userAgent: z
          .string()
          .max(1000)
          .optional()
          .describe("The browser's user agent, kept as consent evidence."),
        pageUrl: z
          .url()
          .max(2048)
          .optional()
          .describe("The page the form sits on, kept as consent evidence."),
      }),
    )
    .use(workspaceMiddleware)
    .output(
      z.object({
        result: z.enum(["pending_confirmation", "subscribed", "already_subscribed", "suppressed"]),
        contact: contactOutput.nullable().describe("Null for a suppressed address."),
        messageId: z
          .string()
          .nullable()
          .describe(
            "The confirmation email, readable with `getEmail`. Null when none was sent, such as over the address's email limit or for `subscribed`.",
          ),
      }),
    )
    .handler(async ({ input, context: { workspace } }) => {
      const { publicDomain, transactionalFrom } = workspace
      if (publicDomain === null || transactionalFrom === null) {
        throw new ORPCError("BAD_REQUEST", {
          message:
            "Set the workspace's transactional sender and public domain before asking for confirmations.",
        })
      }

      const topics = await getRequestedTopics(workspace.id, input.topics)
      const reason = await findRejectReason(input.email)
      if (reason) throw getAddressRejectedError(reason)

      const request = await requestSubscription({
        workspaceId: workspace.id,
        contact: getContactInput(input),
        topics,
        evidence: {
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
          pageUrl: input.pageUrl,
        },
        doubleOptIn: input.doubleOptIn,
      })

      switch (request.result) {
        case "refused":
          throw getIssuesError(request.issues)
        case "suppressed":
          return { result: request.result, contact: null, messageId: null }
        case "already_subscribed":
        case "subscribed":
          return { result: request.result, contact: request.contact, messageId: null }
      }

      // Over the address's email limit: the request is on record, and the earlier link still works.
      if (request.consent.emailedAt === null) {
        return { result: request.result, contact: request.contact, messageId: null }
      }

      const message = await sendConfirmationEmail({
        workspace: { ...workspace, publicDomain, transactionalFrom },
        to: request.contact.email,
        consent: request.consent,
        topicNames: topics.map(topic => topic.name),
      })

      return { result: request.result, contact: request.contact, messageId: message.id }
    }),

  delete: contactsProcedure
    .route({
      method: "DELETE",
      path: "/workspaces/{workspace}/contacts/{contact}",
      operationId: "deleteContact",
      summary: "Delete a contact",
      description: [
        "By id or by email address. The messages sent to it stay in the log.",
        "Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(contactKeyInput)
    .use(workspaceMiddleware)
    .output(contactOutput)
    .handler(async ({ input, context }) => {
      const contact = await deleteContact({
        workspaceId: context.workspace.id,
        contact: input.contact,
      })
      if (!contact) throw getNotFoundError("contact", input.contact)

      return contact
    }),
}
