import { CONTACT_PROPERTY_OPERATORS } from "@chute/core/contact-properties"
import {
  formatSegmentIssues,
  SEGMENT_DATE_FIELDS,
  SEGMENT_DATE_OPERATORS,
  SEGMENT_DESCRIPTION_MAX_LENGTH,
  SEGMENT_GROUP_MAX_CONDITIONS,
  SEGMENT_MATCHES,
  SEGMENT_MAX_LIMIT,
  SEGMENT_NAME_MAX_LENGTH,
  SEGMENT_SORT_DIRECTIONS,
  SEGMENT_STATUS_OPERATORS,
  SEGMENT_TOPIC_OPERATORS,
  type SegmentFilter,
  type SegmentIssue,
} from "@chute/core/segments"
import { TOPIC_KEY_MAX_LENGTH } from "@chute/core/topics"
import { listSegmentHoldingBroadcasts } from "@chute/database/broadcasts"
import { isUniqueViolation } from "@chute/database/errors"
import {
  countSegmentContacts,
  createSegment,
  deleteSegment,
  findSegment,
  findSegmentQuery,
  listSegments,
  resolveWorkspaceSegmentFilter,
  updateSegment,
} from "@chute/database/segments"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { authedProcedure, workspaceMiddleware } from "../procedures"
import { getNotFoundError } from "../rejections"
import { contactStatus, workspaceInput } from "../schemas"

/**
 * A workspace's segments: saved filters over its contacts, which a broadcast resolves to its
 * recipients. They need the `contacts` scope, like the contact list filters they extend.
 */

const segmentsProcedure = authedProcedure.meta({ scope: "contacts" })

const readProcedure = segmentsProcedure.meta({ readOnly: true })

const propertyCondition = z.object({
  field: z.literal("property"),
  property: z.string().min(1).max(100).describe("A property name from the schema."),
  operator: z.enum(CONTACT_PROPERTY_OPERATORS),
  value: z
    .union([z.string().max(1000), z.number(), z.boolean()])
    .optional()
    .describe("Read as the property's type. Left out for `exists` and `notExists`."),
})

const topicCondition = z.object({
  field: z.literal("topic"),
  topic: z.string().min(1).max(TOPIC_KEY_MAX_LENGTH).describe("The topic's key."),
  operator: z
    .enum(SEGMENT_TOPIC_OPERATORS)
    .describe("Whether the contact counts as subscribed, by the rule every send follows."),
})

const statusCondition = z.object({
  field: z.literal("status"),
  operator: z.enum(SEGMENT_STATUS_OPERATORS),
  values: z
    .array(contactStatus)
    .min(1, "Pick at least one status.")
    .max(contactStatus.options.length),
})

const dateCondition = z.object({
  field: z
    .enum(SEGMENT_DATE_FIELDS)
    .describe(
      "`signedUpAt` is the contact's first confirmed consent, or its creation without one. `lastClickedAt` is its last tracked click.",
    ),
  operator: z
    .enum(SEGMENT_DATE_OPERATORS)
    .describe(
      "`withinDays` and `olderThanDays` count days back from now. `exists` and `notExists` apply to `lastClickedAt` only.",
    ),
  value: z
    .union([z.string().max(40), z.number()])
    .optional()
    .describe(
      "An ISO 8601 date, where a calendar date covers the whole UTC day, or a number of days.",
    ),
})

const condition = z.discriminatedUnion("field", [
  propertyCondition,
  topicCondition,
  statusCondition,
  dateCondition,
])

const nestedGroup = z.object({
  match: z.enum(SEGMENT_MATCHES),
  conditions: z.array(condition).max(SEGMENT_GROUP_MAX_CONDITIONS),
})

const segmentFilter = z
  .object({
    match: z
      .enum(SEGMENT_MATCHES)
      .describe("`all` needs every condition to hold, `any` needs one."),
    conditions: z
      .array(z.union([condition, nestedGroup]))
      .max(SEGMENT_GROUP_MAX_CONDITIONS)
      .describe("Conditions, and groups of conditions one level deep."),
  })
  .describe("The tree of conditions. An empty `all` matches every contact.")

const segmentSort = z
  .object({
    field: z.enum(SEGMENT_DATE_FIELDS),
    direction: z.enum(SEGMENT_SORT_DIRECTIONS),
  })
  .describe("The order the segment keeps its contacts in. A contact without the date sorts last.")

const limit = z
  .number()
  .int()
  .min(1)
  .max(SEGMENT_MAX_LIMIT)
  .describe("How many contacts the segment keeps, the first in its order.")

const name = z.string().trim().min(1).max(SEGMENT_NAME_MAX_LENGTH)

const description = z.string().trim().min(1).max(SEGMENT_DESCRIPTION_MAX_LENGTH)

const segmentOutput = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  filter: segmentFilter,
  sort: segmentSort.nullable().describe("Null keeps the newest signups first."),
  limit: limit.nullable().describe("Null keeps every match."),
  createdAt: z.date(),
  updatedAt: z.date(),
  workspaceId: z.string(),
})

const countOutput = z.object({
  matched: z.number().int().describe("How many contacts match the conditions."),
  count: z.number().int().describe("How many the segment keeps after its limit."),
})

const segmentIdInput = workspaceInput.extend({
  segmentId: z.string().min(1).describe("The segment's id."),
})

function getIssuesError(code: "BAD_REQUEST" | "CONFLICT", issues: SegmentIssue[]) {
  return new ORPCError(code, { message: formatSegmentIssues(issues), data: { issues } })
}

/**
 * Refuses a change to who the segment selects while a broadcast holds it: a person approves
 * the recipients a segment selects, so a change after the request would send to people nobody
 * approved.
 */
async function assertSegmentNotHeld(workspaceId: string, id: string, action: string) {
  const broadcasts = await listSegmentHoldingBroadcasts(workspaceId, id)
  if (broadcasts.length === 0) return

  const names = broadcasts.map(broadcast => `"${broadcast.subject}" (${broadcast.status})`)
  throw new ORPCError("CONFLICT", {
    message: `The segment cannot ${action} while a broadcast uses it: ${names.join(", ")}. Send, cancel or change the broadcast first.`,
  })
}

function getNameTakenError(segmentName: string) {
  return new ORPCError("CONFLICT", {
    message: `The workspace already has a segment "${segmentName}".`,
  })
}

/** The tree checked against the workspace's schema and topics, or a 400 naming each issue. */
async function getResolvedFilter(workspaceId: string, filter: SegmentFilter) {
  const result = await resolveWorkspaceSegmentFilter(workspaceId, filter)
  if (!("filter" in result)) throw getIssuesError("BAD_REQUEST", result.issues)

  return result.filter
}

export const segmentsRouter = {
  list: readProcedure
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/segments",
      operationId: "listSegments",
      summary: "List a workspace's segments",
      description: "By name. Needs the `contacts` scope.",
    })
    .input(workspaceInput)
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(segmentOutput) }))
    .handler(async ({ context }) => ({ data: await listSegments(context.workspace.id) })),

  get: readProcedure
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/segments/{segmentId}",
      operationId: "getSegment",
      summary: "Get a segment",
      description: "Needs the `contacts` scope.",
    })
    .input(segmentIdInput)
    .use(workspaceMiddleware)
    .output(segmentOutput)
    .handler(async ({ input, context }) => {
      const segment = await findSegment({ workspaceId: context.workspace.id, id: input.segmentId })
      if (!segment) throw getNotFoundError("segment", input.segmentId)

      return segment
    }),

  create: segmentsProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/segments",
      successStatus: 201,
      operationId: "createSegment",
      summary: "Add a segment",
      description: [
        "Saves a filter over the workspace's contacts: properties from the schema, topic subscriptions, status, signup date and last click, in groups that match all or any.",
        "A sort and a limit keep the first N, such as the newest 1,000 signups.",
        "Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        name,
        description: description.optional(),
        filter: segmentFilter,
        sort: segmentSort.optional(),
        limit: limit.optional(),
      }),
    )
    .use(workspaceMiddleware)
    .output(segmentOutput)
    .handler(async ({ input, context }) => {
      const workspaceId = context.workspace.id
      await getResolvedFilter(workspaceId, input.filter)

      try {
        return await createSegment({
          workspaceId,
          name: input.name,
          description: input.description,
          filter: input.filter,
          sort: input.sort,
          limit: input.limit,
        })
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        throw getNameTakenError(input.name)
      }
    }),

  update: segmentsProcedure
    .meta({ idempotent: true })
    .route({
      method: "PATCH",
      path: "/workspaces/{workspace}/segments/{segmentId}",
      operationId: "updateSegment",
      summary: "Change a segment",
      description: [
        "Changes the name, the description, the filter, the sort or the limit.",
        "A null clears the description, the sort or the limit. The filter, the sort and the",
        "limit answer 409 while a broadcast that names the segment awaits approval, is",
        "approved or scheduled, sends or is paused. Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(
      segmentIdInput.extend({
        name: name.optional(),
        description: description.nullable().optional(),
        filter: segmentFilter.optional(),
        sort: segmentSort.nullable().optional(),
        limit: limit.nullable().optional(),
      }),
    )
    .use(workspaceMiddleware)
    .output(segmentOutput)
    .handler(async ({ input, context }) => {
      const workspaceId = context.workspace.id
      if (input.filter) await getResolvedFilter(workspaceId, input.filter)
      if (input.filter !== undefined || input.sort !== undefined || input.limit !== undefined) {
        await assertSegmentNotHeld(workspaceId, input.segmentId, "change who it selects")
      }

      try {
        const segment = await updateSegment({
          workspaceId,
          id: input.segmentId,
          name: input.name,
          description: input.description,
          filter: input.filter,
          sort: input.sort,
          limit: input.limit,
        })
        if (!segment) throw getNotFoundError("segment", input.segmentId)

        return segment
      } catch (error) {
        if (!isUniqueViolation(error) || input.name === undefined) throw error
        throw getNameTakenError(input.name)
      }
    }),

  delete: segmentsProcedure
    .route({
      method: "DELETE",
      path: "/workspaces/{workspace}/segments/{segmentId}",
      operationId: "deleteSegment",
      summary: "Delete a segment",
      description: [
        "Deletes the saved filter. Its contacts stay. Answers 409 while a broadcast that names",
        "the segment awaits approval, is approved or scheduled, sends or is paused. Needs the",
        "`contacts` scope.",
      ].join(" "),
    })
    .input(segmentIdInput)
    .use(workspaceMiddleware)
    .output(segmentOutput)
    .handler(async ({ input, context }) => {
      await assertSegmentNotHeld(context.workspace.id, input.segmentId, "be deleted")
      const segment = await deleteSegment({
        workspaceId: context.workspace.id,
        id: input.segmentId,
      })
      if (!segment) throw getNotFoundError("segment", input.segmentId)

      return segment
    }),

  getCount: readProcedure
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/segments/{segmentId}/count",
      operationId: "getSegmentCount",
      summary: "Count a segment's contacts",
      description: [
        "How many contacts match now, and how many the segment keeps after its limit.",
        "Answers 409 when a property or a topic the segment names was deleted since: change the segment first.",
        "Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(segmentIdInput)
    .use(workspaceMiddleware)
    .output(countOutput)
    .handler(async ({ input, context }) => {
      const result = await findSegmentQuery({
        workspaceId: context.workspace.id,
        id: input.segmentId,
      })
      if (!result) throw getNotFoundError("segment", input.segmentId)
      if ("issues" in result) throw getIssuesError("CONFLICT", result.issues)

      return await countSegmentContacts(result.query)
    }),

  // A POST, since the tree does not fit a query string. It changes nothing.
  preview: readProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/segments/preview",
      operationId: "previewSegment",
      summary: "Count the contacts an unsaved filter matches",
      description: [
        "Checks a filter as a create would and counts its contacts without saving anything.",
        "Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(workspaceInput.extend({ filter: segmentFilter, limit: limit.optional() }))
    .use(workspaceMiddleware)
    .output(countOutput)
    .handler(async ({ input, context }) => {
      const workspaceId = context.workspace.id
      const filter = await getResolvedFilter(workspaceId, input.filter)

      return await countSegmentContacts({ workspaceId, filter, limit: input.limit })
    }),
}
